"""Airflow: mỗi mục trong schedules.yaml thành một DAG hai bước  submit -> wait.

Triển khai: đặt file này (hoặc symlink) vào thư mục dags/ của Airflow, cài gói `etl` vào cùng môi trường,
đặt biến môi trường JOBS_DB_URL, REDIS_URL cho scheduler/worker của Airflow.
  submit : đẩy job vào hàng đợi (idempotent theo ngày logic `ds`, retry của Airflow không tạo job trùng)
  wait   : chờ job xong; thất bại -> task đỏ trên giao diện Airflow (Airflow retry chỉ chờ lại, không chạy lại job)
Lưu ý: file chưa được kiểm thử với Airflow thật trong repo này (test chỉ chạy các hàm thuần ở schedules.py).
"""
from datetime import date, datetime, timedelta

from etl.jobs.config import make_queue, make_store
from etl.jobs.service import wait_for_job
from etl.scheduler.schedules import load_schedules, scheduled_job_id, scheduled_submit

try:
    from airflow import DAG
    from airflow.operators.python import PythonOperator
except ImportError:  # chạy ngoài Airflow (vd. test, import kiểm tra)
    DAG = None


def _submit(entry, ds, **_):
    return scheduled_submit(make_store(), make_queue(), entry, date.fromisoformat(ds))


def _wait(entry, ds, **_):
    jid = scheduled_job_id(entry["id"], entry["tenant"], date.fromisoformat(ds))
    wait_for_job(make_store(), jid, timeout=entry.get("timeout_seconds", 3600))


def build_dags(path: str = "schedules.yaml") -> dict:
    dags = {}
    for entry in load_schedules(path):
        with DAG(dag_id=f"etl_{entry['id']}", schedule=entry["cron"], start_date=datetime(2026, 1, 1),
                 catchup=False, max_active_runs=1, tags=["etl", entry["tenant"]],
                 default_args={"retries": 2, "retry_delay": timedelta(minutes=2)},
                 doc_md=entry.get("description")) as dag:
            s = PythonOperator(task_id="submit", python_callable=_submit, op_kwargs={"entry": entry})
            w = PythonOperator(task_id="wait", python_callable=_wait, op_kwargs={"entry": entry})
            s >> w
        dags[dag.dag_id] = dag
    return dags


if DAG is not None:
    globals().update(build_dags())   # Airflow tìm DAG trong namespace của module
