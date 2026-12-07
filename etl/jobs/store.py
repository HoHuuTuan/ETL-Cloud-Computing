"""Lưu trạng thái job + log vào PostgreSQL (control plane). Chạy được cả SQLite để test.

Bảng `jobs` / `job_logs` đều có tenant_id để Người 3 gắn RLS. Worker dùng tài khoản dịch vụ (bỏ qua RLS)
nhưng mọi truy vấn của API/dashboard phải đi qua RLS theo tenant_id.

Chống ghi chồng (fencing): mọi lệnh cập nhật kết quả đều kèm điều kiện `locked_by = worker_id`.
Worker bị coi là chết (hết lease) và job đã giao cho worker khác thì lệnh ghi của worker cũ không có tác dụng.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import (JSON, Column, Date, DateTime, Index, Integer, MetaData, String, Table, Text, and_, create_engine, func,
                        insert, or_, select, update)
from sqlalchemy.exc import IntegrityError

QUEUED, RUNNING, RETRYING, SUCCEEDED, FAILED, DEAD = "queued", "running", "retrying", "succeeded", "failed", "dead"
TERMINAL = {SUCCEEDED, FAILED, DEAD}

metadata = MetaData()
jobs = Table(
    "jobs", metadata,
    Column("id", String(64), primary_key=True),
    Column("tenant_id", String(64), nullable=False, index=True),
    Column("name", String(200)),
    Column("config", JSON, nullable=False),          # cấu hình pipeline (chưa nạp ${ENV}; bí mật không lưu ở đây)
    Column("run_date", Date, nullable=False),        # cố định lúc tạo job -> retry qua nửa đêm vẫn ghi cùng đường dẫn
    Column("status", String(16), nullable=False, default=QUEUED),
    Column("attempts", Integer, nullable=False, default=0),
    Column("max_attempts", Integer, nullable=False, default=5),
    Column("locked_by", String(100)),
    Column("locked_until", DateTime),
    Column("next_retry_at", DateTime),
    Column("output_path", Text),
    Column("rows_in", Integer),
    Column("rows_out", Integer),
    Column("error", Text),
    Column("created_at", DateTime, nullable=False),
    Column("updated_at", DateTime, nullable=False),
    Column("started_at", DateTime),
    Column("finished_at", DateTime),
    Index("ix_jobs_status_updated", "status", "updated_at"),
)
job_logs = Table(
    "job_logs", metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("job_id", String(64), nullable=False, index=True),
    Column("tenant_id", String(64), nullable=False, index=True),
    Column("ts", DateTime, nullable=False),
    Column("level", String(10), nullable=False),
    Column("message", Text, nullable=False),
    Column("data", JSON),
)


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)  # lưu UTC không múi giờ cho giống nhau giữa SQLite/PostgreSQL


class JobStore:
    def __init__(self, url: str | None = None, engine=None):
        self.engine = engine or create_engine(url, pool_pre_ping=True)

    def init_db(self) -> None:
        metadata.create_all(self.engine)

    # ---------- producer ----------
    def create_job(self, tenant_id: str, config: dict, run_date: date | None = None, max_attempts: int = 5,
                   job_id: str | None = None, name: str | None = None) -> tuple[str, bool]:
        """Tạo job. Trả về (job_id, created). Nếu job_id đã tồn tại (cùng tenant) -> (job_id, False): dùng làm
        idempotency key để API/scheduler gọi lại không tạo job trùng."""
        job_id = job_id or uuid.uuid4().hex
        now = utcnow()
        row = dict(id=job_id, tenant_id=tenant_id, name=name or config.get("name"), config=config,
                   run_date=run_date or date.today(), status=QUEUED, attempts=0, max_attempts=max_attempts,
                   created_at=now, updated_at=now)
        try:
            with self.engine.begin() as c:
                c.execute(insert(jobs).values(**row))
            return job_id, True
        except IntegrityError:
            existing = self.get(job_id)
            if not existing or existing["tenant_id"] != tenant_id:
                raise ValueError(f"job_id {job_id!r} đã được dùng") from None
            return job_id, False

    # ---------- đọc ----------
    def get(self, job_id: str) -> dict | None:
        with self.engine.connect() as c:
            r = c.execute(select(jobs).where(jobs.c.id == job_id)).mappings().first()
        return dict(r) if r else None

    def logs(self, job_id: str) -> list[dict]:
        with self.engine.connect() as c:
            rows = c.execute(select(job_logs).where(job_logs.c.job_id == job_id).order_by(job_logs.c.id)).mappings()
            return [dict(r) for r in rows]

    def stuck_queued(self, older_than_s: float) -> list[dict]:
        """Job 'queued' quá lâu: producer đã ghi DB nhưng chưa đẩy được vào hàng đợi (hoặc tin nhắn bị mất)."""
        cutoff = utcnow() - timedelta(seconds=older_than_s)
        with self.engine.connect() as c:
            rows = c.execute(select(jobs.c.id, jobs.c.tenant_id)
                             .where(and_(jobs.c.status == QUEUED, jobs.c.updated_at < cutoff))).mappings()
            return [dict(r) for r in rows]

    # ---------- worker ----------
    def claim(self, job_id: str, worker_id: str, lease_s: float) -> bool:
        """Nhận job một cách nguyên tử. Chỉ một worker thắng, kể cả khi tin nhắn bị giao hai lần.
        Job đang 'running' nhưng lease đã hết (worker cũ chết) cũng được nhận lại."""
        now = utcnow()
        with self.engine.begin() as c:
            res = c.execute(
                update(jobs)
                .where(and_(jobs.c.id == job_id,
                            or_(jobs.c.status.in_([QUEUED, RETRYING]),
                                and_(jobs.c.status == RUNNING, jobs.c.locked_until < now))))
                .values(status=RUNNING, attempts=jobs.c.attempts + 1, locked_by=worker_id,
                        locked_until=now + timedelta(seconds=lease_s), updated_at=now,
                        started_at=func.coalesce(jobs.c.started_at, now), error=None))
            return res.rowcount == 1

    def _guarded(self, job_id, worker_id, **values) -> bool:
        with self.engine.begin() as c:
            res = c.execute(update(jobs).where(and_(jobs.c.id == job_id, jobs.c.locked_by == worker_id,
                                                    jobs.c.status == RUNNING))
                            .values(updated_at=utcnow(), **values))
            return res.rowcount == 1

    def extend_lease(self, job_id: str, worker_id: str, lease_s: float) -> bool:
        return self._guarded(job_id, worker_id, locked_until=utcnow() + timedelta(seconds=lease_s))

    def mark_succeeded(self, job_id, worker_id, output_path, rows_in, rows_out) -> bool:
        return self._guarded(job_id, worker_id, status=SUCCEEDED, output_path=output_path, rows_in=rows_in,
                             rows_out=rows_out, error=None, finished_at=utcnow(), locked_by=None, locked_until=None)

    def mark_retry(self, job_id, worker_id, error: str, next_retry_at: datetime) -> bool:
        return self._guarded(job_id, worker_id, status=RETRYING, error=error, next_retry_at=next_retry_at,
                             locked_by=None, locked_until=None)

    def mark_failed(self, job_id, worker_id, error: str, dead: bool = False) -> bool:
        return self._guarded(job_id, worker_id, status=DEAD if dead else FAILED, error=error,
                             finished_at=utcnow(), locked_by=None, locked_until=None)

    def mark_dead_unclaimed(self, job_id: str, error: str) -> None:
        """Đưa job vào trạng thái dead khi không có worker nào giữ (vd. job vượt số lần thử do worker chết liên tục)."""
        with self.engine.begin() as c:
            c.execute(update(jobs).where(and_(jobs.c.id == job_id, jobs.c.status.notin_(TERMINAL)))
                      .values(status=DEAD, error=error, finished_at=utcnow(), locked_by=None,
                              locked_until=None, updated_at=utcnow()))

    def reset_for_retry(self, job_id: str) -> bool:
        """Cho job failed/dead chạy lại từ đầu (vd. sau khi sửa nguồn lỗi)."""
        with self.engine.begin() as c:
            res = c.execute(update(jobs).where(and_(jobs.c.id == job_id, jobs.c.status.in_([FAILED, DEAD])))
                            .values(status=QUEUED, attempts=0, error=None, finished_at=None, locked_by=None,
                                    locked_until=None, updated_at=utcnow()))
            return res.rowcount == 1

    def add_log(self, job_id: str, tenant_id: str, level: str, message: str, data: dict | None = None) -> None:
        with self.engine.begin() as c:
            c.execute(insert(job_logs).values(job_id=job_id, tenant_id=tenant_id, ts=utcnow(), level=level,
                                              message=message, data=data))