"""Lịch chạy pipeline (schedules.yaml) + hàm dùng chung cho Airflow/Prefect.

Scheduler KHÔNG tự chạy ETL: nó chỉ gọi submit_job() để đẩy job vào hàng đợi, worker mới chạy.
Nhờ vậy lịch chạy, hàng đợi và worker auto-scale cùng một đường, và dashboard thấy mọi job như nhau.
"""
from __future__ import annotations

import hashlib
from datetime import date

import yaml

from etl.core.config import load_raw
from etl.jobs.queue import Queue
from etl.jobs.service import submit_job
from etl.jobs.store import JobStore


def load_schedules(path: str = "schedules.yaml") -> list[dict]:
    """Mỗi mục: {id, tenant, pipeline, cron, [max_attempts], [description]}."""
    with open(path, encoding="utf-8") as f:
        items = (yaml.safe_load(f) or {}).get("schedules", [])
    seen = set()
    for it in items:
        for k in ("id", "tenant", "pipeline", "cron"):
            if not it.get(k):
                raise ValueError(f"schedule thiếu '{k}': {it}")
        if it["id"] in seen:
            raise ValueError(f"schedule id trùng: {it['id']}")
        seen.add(it["id"])
    return items


def scheduled_job_id(schedule_id: str, tenant: str, run_date: date) -> str:
    """job_id xác định theo (lịch, tenant, ngày): Airflow/Prefect retry cùng một lần chạy -> cùng job_id -> không tạo job trùng."""
    h = hashlib.sha1(f"{schedule_id}|{tenant}".encode()).hexdigest()[:12]
    return f"sch-{h}-{run_date.isoformat()}"


def scheduled_submit(store: JobStore, queue: Queue, entry: dict, run_date: date) -> str:
    cfg = load_raw(entry["pipeline"])   # giữ nguyên ${ENV}: bí mật do worker nạp lúc chạy
    return submit_job(store, queue, entry["tenant"], cfg, run_date=run_date,
                      max_attempts=entry.get("max_attempts", 5),
                      job_id=scheduled_job_id(entry["id"], entry["tenant"], run_date))
