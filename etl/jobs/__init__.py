"""Hàng đợi + worker chạy job ETL (Giai đoạn 2).

    producer (API/scheduler):  submit_job(store, queue, tenant, config)  -> ghi job vào DB, đẩy job_id vào hàng đợi
    consumer (worker):         Worker(store, queue).run_forever()         -> lấy job, chạy ETL, ghi kết quả/log
"""
from etl.jobs.errors import is_transient  # noqa: F401
from etl.jobs.queue import MemoryQueue, Message, Queue, RedisQueue  # noqa: F401
from etl.jobs.service import submit_job, wait_for_job  # noqa: F401
from etl.jobs.store import JobStore  # noqa: F401
from etl.jobs.worker import Worker, WorkerConfig  # noqa: F401
