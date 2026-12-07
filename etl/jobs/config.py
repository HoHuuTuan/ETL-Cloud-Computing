"""Dựng store/queue từ biến môi trường (Docker, Cloud Run, Airflow dùng chung)."""
from __future__ import annotations

import os

from etl.jobs.queue import MemoryQueue, Queue, RedisQueue
from etl.jobs.store import JobStore


def make_store() -> JobStore:
    """JOBS_DB_URL: PostgreSQL (Supabase/Neon) khi chạy thật. Mặc định SQLite cục bộ để thử nhanh.
    Khi có nhiều worker auto-scale, dùng URL của pooler (PgBouncer/Supabase pooler) để không cạn kết nối."""
    return JobStore(os.environ.get("JOBS_DB_URL", "sqlite:///etl_jobs.db"))


def make_queue(visibility_timeout: float | None = None) -> Queue:
    """ETL_QUEUE=redis (mặc định) | memory (chỉ một tiến trình, để thử)."""
    vt = visibility_timeout or float(os.environ.get("ETL_VISIBILITY_TIMEOUT", "450"))
    if os.environ.get("ETL_QUEUE", "redis").lower() == "memory":
        return MemoryQueue(visibility_timeout=vt)
    return RedisQueue(url=os.environ.get("REDIS_URL", "redis://localhost:6379/0"), visibility_timeout=vt)
