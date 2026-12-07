"""Prefect: cùng ý tưởng với Airflow, dạng flow. Chạy thử:  python -m etl.scheduler.prefect_flow <schedule_id>
Triển khai theo lịch:  prefect deploy (dùng `cron` trong schedules.yaml). Chưa kiểm thử với Prefect thật trong repo này."""
import sys
from datetime import date

from etl.jobs.config import make_queue, make_store
from etl.jobs.service import wait_for_job
from etl.scheduler.schedules import load_schedules, scheduled_submit

try:
    from prefect import flow, task
except ImportError:  # cho phép import khi chưa cài Prefect
    def task(fn=None, **_):
        return fn if fn else (lambda f: f)
    flow = task


@task(retries=2, retry_delay_seconds=60)
def submit(entry: dict, run_date: date) -> str:
    return scheduled_submit(make_store(), make_queue(), entry, run_date)


@task(retries=1)
def wait(job_id: str, timeout: float = 3600) -> dict:
    return wait_for_job(make_store(), job_id, timeout=timeout)


@flow(name="etl-scheduled-pipeline")
def run_schedule(schedule_id: str, path: str = "schedules.yaml", run_date: date | None = None) -> dict:
    entry = next(e for e in load_schedules(path) if e["id"] == schedule_id)
    job_id = submit(entry, run_date or date.today())
    return wait(job_id, entry.get("timeout_seconds", 3600))


if __name__ == "__main__":
    run_schedule(sys.argv[1])
