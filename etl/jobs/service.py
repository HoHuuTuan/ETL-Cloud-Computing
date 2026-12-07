"""Phía producer: API hoặc scheduler gọi để tạo job."""
from __future__ import annotations

import logging
import time
from datetime import date

from etl.core.contract import validate_config
from etl.jobs.queue import Queue
from etl.jobs.store import TERMINAL, SUCCEEDED, JobStore

log = logging.getLogger("etl.jobs")


def submit_job(store: JobStore, queue: Queue, tenant_id: str, config: dict, run_date: date | None = None,
               max_attempts: int = 5, job_id: str | None = None) -> str:
    """Kiểm tra cấu hình (fail sớm, trước khi tốn tài nguyên) -> ghi job vào DB -> đẩy vào hàng đợi.

    `job_id` tự đặt đóng vai idempotency key: gọi lại cùng job_id (API retry, Airflow retry) không tạo job trùng
    và không đẩy tin nhắn trùng. `config` giữ nguyên ${ENV} và {{tenant_id}}; worker mới nạp lúc chạy,
    nên mật khẩu không bao giờ nằm trong DB.
    """
    from etl.core.base import RunContext
    RunContext(tenant_id=tenant_id, run_id=job_id or "")   # kiểm tra tenant_id/job_id hợp lệ (chống path traversal)
    validate_config(config)
    job_id, created = store.create_job(tenant_id, config, run_date=run_date, max_attempts=max_attempts, job_id=job_id)
    if created:
        store.add_log(job_id, tenant_id, "INFO", "Đã tạo job, chờ worker")
        queue.push(job_id, tenant_id)
        log.info("đã đưa job vào hàng đợi", extra={"job_id": job_id, "tenant_id": tenant_id})
    return job_id


def resubmit(store: JobStore, queue: Queue, job_id: str) -> bool:
    """Chạy lại job failed/dead (từ DLQ hoặc từ nút 'Chạy lại' trên dashboard)."""
    job = store.get(job_id)
    if not job or not store.reset_for_retry(job_id):
        return False
    if not queue.requeue_dead(job_id):      # còn nằm trong DLQ: requeue_dead vừa bỏ ra và đẩy lại
        queue.push(job_id, job["tenant_id"])  # failed (không qua DLQ): đẩy tin mới
    store.add_log(job_id, job["tenant_id"], "INFO", "Chạy lại theo yêu cầu")
    return True


def wait_for_job(store: JobStore, job_id: str, timeout: float = 3600, poll: float = 2.0, sleep=time.sleep) -> dict:
    """Chờ job xong (cho Airflow/Prefect: task chỉ 'xanh' khi job thật sự thành công)."""
    end = time.time() + timeout
    while True:
        job = store.get(job_id)
        if job is None:
            raise LookupError(f"không có job {job_id}")
        if job["status"] in TERMINAL:
            if job["status"] != SUCCEEDED:
                raise RuntimeError(f"job {job_id} {job['status']}: {job['error']}")
            return job
        if time.time() >= end:
            raise TimeoutError(f"job {job_id} chưa xong sau {timeout}s (trạng thái: {job['status']})")
        sleep(poll)
