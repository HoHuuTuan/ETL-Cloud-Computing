"""Worker stateless: lấy job từ hàng đợi -> đọc cấu hình từ DB -> chạy ETL -> ghi kết quả + log.

Không giữ trạng thái trong bộ nhớ/đĩa: trạng thái ở PostgreSQL, dữ liệu ở object storage, nên chạy bao nhiêu
bản sao cũng được (auto-scale theo độ dài hàng đợi) và bị tắt bất kỳ lúc nào cũng không mất job.

Bảo đảm:
- Idempotent: đường dẫn kết quả gắn job_id (loader dùng run_id=job_id) + run_date cố định trong job -> chạy lại ghi đè
  đúng file cũ. Hai bản sao nhận cùng tin nhắn: claim() nguyên tử chỉ cho một bên chạy.
- Lỗi tạm thời -> retry với backoff luỹ thừa + jitter; hết số lần -> trạng thái 'dead' + dead-letter queue.
- Lỗi vĩnh viễn (cấu hình sai, dữ liệu sai) -> 'failed' ngay, không phí lần thử.
- Worker chết giữa chừng -> hết lease -> tin nhắn được trả về hàng đợi -> worker khác chạy lại.
"""
from __future__ import annotations

import logging
import os
import random
import socket
import threading
import time
import traceback
from dataclasses import dataclass, field
from datetime import timedelta

from etl.core import logging as elog
from etl.core.base import RunContext
from etl.core.config import expand_env, render
from etl.core.contract import validate_config
from etl.core.pipeline import Pipeline
from etl.jobs.errors import is_transient
from etl.jobs.queue import Message, Queue
from etl.jobs.store import TERMINAL, JobStore, utcnow

log = logging.getLogger("etl.worker")


def backoff_delay(attempt: int, base: float, cap: float, jitter: float, rng=random) -> float:
    """Chờ base*2^(attempt-1) giây, tối đa cap, cộng/trừ ngẫu nhiên ±jitter (tránh mọi job retry cùng lúc)."""
    d = min(cap, base * 2 ** max(0, attempt - 1))
    return max(0.0, d * (1 + rng.uniform(-jitter, jitter)))


@dataclass
class WorkerConfig:
    worker_id: str = field(default_factory=lambda: f"{socket.gethostname()}-{os.getpid()}")
    lease_seconds: float = 300         # job phải gia hạn lease (heartbeat) trong khoảng này, nếu không bị coi là chết
    poll_timeout: float = 5
    backoff_base: float = 5
    backoff_cap: float = 600
    jitter: float = 0.2
    sweep_interval: float = 30         # chu kỳ dọn: trả tin nhắn của worker chết + đẩy lại job 'queued' bị bỏ rơi
    orphan_after: float = 120          # job 'queued' quá lâu mà không có tin nhắn -> đẩy lại
    error_pause: float = 3             # nghỉ bao lâu sau khi gặp lỗi kết nối rồi mới thử lại


def execute_job(job: dict, on_event=None):
    """Chạy một job: nạp ${ENV}/{{tenant_id}} -> kiểm tra hợp đồng -> Pipeline. Trả về RunResult."""
    tenant_id, run_date = job["tenant_id"], job["run_date"]
    cfg = render(expand_env(job["config"]), tenant_id, run_date)
    validate_config(cfg)
    ctx = RunContext(tenant_id=tenant_id, run_date=run_date, run_id=job["id"])
    return Pipeline.from_config(cfg).run_detailed(ctx, on_event)


class Worker:
    def __init__(self, store: JobStore, queue: Queue, config: WorkerConfig | None = None,
                 runner=execute_job, rng=random):
        self.store, self.queue, self.cfg, self.runner, self.rng = store, queue, config or WorkerConfig(), runner, rng
        self._last_sweep = 0.0

    # ---------- vòng lặp ----------
    def run_forever(self, stop: threading.Event | None = None) -> None:
        stop = stop or threading.Event()
        log.info("worker khởi động", extra={"worker_id": self.cfg.worker_id})
        while not stop.is_set():
            try:
                self.maybe_sweep()
                self.run_once()
            except Exception:  # noqa: BLE001 - Redis/DB chập chờn không được làm chết worker; chờ rồi thử lại
                log.exception("lỗi kết nối hàng đợi/DB, thử lại sau 3s")
                stop.wait(self.cfg.error_pause)
        log.info("worker dừng", extra={"worker_id": self.cfg.worker_id})

    def run_once(self) -> bool:
        """Xử lý tối đa một tin nhắn. Trả về True nếu có tin nhắn."""
        msg = self.queue.pop(self.cfg.poll_timeout)
        if msg is None:
            return False
        self.handle(msg)
        return True

    def maybe_sweep(self, force: bool = False) -> None:
        if not force and time.time() - self._last_sweep < self.cfg.sweep_interval:
            return
        self._last_sweep = time.time()
        n = self.queue.requeue_stale()
        if n:
            log.warning("trả %d tin nhắn của worker đã chết về hàng đợi", n)
        for j in self.store.stuck_queued(self.cfg.orphan_after):
            log.warning("job %s ở trạng thái queued quá lâu, đẩy lại", j["id"])
            self.queue.push(j["id"], j["tenant_id"])

    # ---------- xử lý một tin nhắn ----------
    def handle(self, msg: Message) -> None:
        with elog.bound(job_id=msg.job_id, tenant_id=msg.tenant_id, worker_id=self.cfg.worker_id):
            try:
                self._handle(msg)
            except Exception:  # noqa: BLE001 - lỗi hạ tầng của chính worker (vd. DB metadata sập)
                # Không ack: tin nhắn ở lại 'processing', hết visibility timeout sẽ được giao lại.
                log.exception("worker gặp lỗi hạ tầng; tin nhắn sẽ được giao lại")

    def _handle(self, msg: Message) -> None:
        job = self.store.get(msg.job_id)
        if job is None:
            log.error("không tìm thấy job trong DB")
            self.queue.dead_letter(msg, "không tìm thấy job trong DB")
            return
        if job["tenant_id"] != msg.tenant_id:
            log.error("tenant_id của tin nhắn không khớp với job")
            self.queue.dead_letter(msg, "tenant_id không khớp")
            return
        if job["status"] in TERMINAL:
            log.info("bỏ qua: job đã kết thúc (%s) – tin nhắn giao trùng", job["status"])
            self.queue.ack(msg)
            return
        if not self.store.claim(job["id"], self.cfg.worker_id, self.cfg.lease_seconds):
            log.info("bỏ qua: job đang được worker khác xử lý")
            self.queue.ack(msg)   # tin nhắn của worker kia vẫn nằm trong hàng đợi của nó
            return

        job = self.store.get(job["id"])
        attempt = job["attempts"]
        if attempt > job["max_attempts"]:
            # Chỉ xảy ra khi các worker trước đó liên tục chết giữa chừng (lần chạy đó cũng được tính là một lần thử)
            self._finish_dead(msg, job, f"vượt {job['max_attempts']} lần thử (worker bị tắt giữa chừng nhiều lần)")
            return
        self._log(job, "INFO", f"Bắt đầu chạy (lần {attempt}/{job['max_attempts']})", {"attempt": attempt})

        stop_hb = threading.Event()
        hb = threading.Thread(target=self._heartbeat, args=(job["id"], msg, stop_hb), daemon=True)
        hb.start()
        try:
            result = self.runner(
                job,
                lambda ev: self._log(
                    job,
                    "INFO",
                    f"{ev['event']} {ev.get('step', ev.get('engine', ''))}: {ev['rows']} dòng",
                    ev
                )
            )
        except Exception as e:  # noqa: BLE001 - mọi lỗi của pipeline đều phải được ghi nhận, không làm chết worker
            stop_hb.set()
            hb.join(timeout=5)
            self._on_error(msg, job, e)
        else:
            stop_hb.set()
            hb.join(timeout=5)
            if self.store.mark_succeeded(job["id"], self.cfg.worker_id, result.path, result.rows_in, result.rows_out):
                self._log(job, "INFO", f"Hoàn thành: {result.rows_in} → {result.rows_out} dòng, ghi {result.path}")
            else:
                log.warning("mất quyền sở hữu job (lease hết hạn) – kết quả không được ghi nhận trạng thái; "
                            "worker mới sẽ chạy lại và ghi đè cùng đường dẫn")
            self.queue.ack(msg)

    def _on_error(self, msg: Message, job: dict, exc: Exception) -> None:
        attempt, max_attempts = job["attempts"], job["max_attempts"]
        err = f"{type(exc).__name__}: {exc}"
        tb = traceback.format_exc(limit=8)
        transient = is_transient(exc)
        if transient and attempt < max_attempts:
            delay = backoff_delay(attempt, self.cfg.backoff_base, self.cfg.backoff_cap, self.cfg.jitter, self.rng)
            ok = self.store.mark_retry(job["id"], self.cfg.worker_id, err, utcnow() + timedelta(seconds=delay))
            if ok:
                self._log(job, "WARNING", f"Lỗi tạm thời, thử lại sau {delay:.0f}s (lần {attempt}/{max_attempts}): {err}",
                          {"attempt": attempt, "retry_in": round(delay, 1), "traceback": tb})
                self.queue.push(job["id"], job["tenant_id"], delay=delay)   # đẩy trước rồi mới ack: chết giữa chừng chỉ gây giao trùng
            self.queue.ack(msg)
        elif transient:
            self._finish_dead(msg, job, f"hết {max_attempts} lần thử: {err}", tb)
        else:
            if self.store.mark_failed(job["id"], self.cfg.worker_id, err):
                self._log(job, "ERROR", f"Lỗi không thể thử lại: {err}", {"attempt": attempt, "traceback": tb})
            self.queue.ack(msg)

    def _finish_dead(self, msg: Message, job: dict, reason: str, tb: str | None = None) -> None:
        if not self.store.mark_failed(job["id"], self.cfg.worker_id, reason, dead=True):
            self.store.mark_dead_unclaimed(job["id"], reason)
        self._log(job, "ERROR", f"Đưa vào dead-letter: {reason}", {"traceback": tb} if tb else None)
        self.queue.dead_letter(msg, reason)

    # ---------- phụ trợ ----------
    def _heartbeat(self, job_id: str, msg: Message, stop: threading.Event) -> None:
        """Gia hạn lease của job (DB) và của tin nhắn (hàng đợi) khi job chạy lâu."""
        every = max(0.05, self.cfg.lease_seconds / 3)
        while not stop.wait(every):
            try:
                if not self.store.extend_lease(job_id, self.cfg.worker_id, self.cfg.lease_seconds):
                    log.warning("không gia hạn được lease – job đã bị worker khác nhận")
                    return
                self.queue.touch(msg, self.cfg.lease_seconds * 1.5)
            except Exception:  # noqa: BLE001
                log.exception("heartbeat lỗi")

    def _log(self, job: dict, level: str, message: str, data: dict | None = None) -> None:
        log.log(getattr(logging, level), message, extra={"attempt": job.get("attempts")})
        try:
            self.store.add_log(job["id"], job["tenant_id"], level, message, data)
        except Exception:  # noqa: BLE001 - mất một dòng log không được làm hỏng job
            log.exception("không ghi được job_logs")