"""CLI:
  python -m etl.cli list
  python -m etl.cli validate pipelines/orders_revenue.yaml
  python -m etl.cli run pipelines/orders_revenue.yaml --tenant acme [--date 2026-11-07] [--run-id r1]
  python -m etl.cli run-all tenants.yaml [--date ...]

Giai đoạn 2 (hàng đợi + worker; cấu hình qua JOBS_DB_URL, REDIS_URL – xem etl/jobs/config.py):
  python -m etl.cli init-db
  python -m etl.cli submit pipelines/csv_to_parquet.yaml --tenant acme [--job-id ID] [--date ...]
  python -m etl.cli worker [--once] [--worker-id ID]
  python -m etl.cli job <job_id>          # trạng thái + log của job
  python -m etl.cli dlq [--retry <job_id>]
"""
from __future__ import annotations

import argparse
import logging
import sys
import time
from datetime import date

import yaml

from etl.core import registry
from etl.core.base import RunContext
from etl.core.config import load_pipeline_config, load_raw
from etl.core.contract import ConfigError, validate_config
from etl.core.pipeline import Pipeline

log = logging.getLogger("etl.cli")


def run_one(pipeline_path: str, tenant: str, run_date: date, run_id: str = "",
            engine_override: str | None = None) -> str:
    ctx = RunContext(tenant_id=tenant, run_date=run_date, run_id=run_id)
    cfg = load_pipeline_config(pipeline_path, tenant, run_date)
    validate_config(cfg)  # lỗi cấu hình báo rõ từng đường dẫn, trước khi chạm vào dữ liệu
    return Pipeline.from_config(cfg).run_detailed(ctx, engine_override=engine_override).path


def run_all(tenants_file: str, run_date: date) -> list[dict]:
    """Chạy mọi pipeline của mọi tenant; lỗi của một tenant KHÔNG làm dừng tenant khác."""
    with open(tenants_file, encoding="utf-8") as f:
        tenants = yaml.safe_load(f)["tenants"]
    results = []
    for tenant, spec in tenants.items():
        for p in spec["pipelines"]:
            t0 = time.time()
            rec = {"tenant": tenant, "pipeline": p}
            try:
                rec.update(status="ok", output=run_one(p, tenant, run_date))
            except Exception as e:  # noqa: BLE001 - cố ý bắt hết để cô lập lỗi
                log.exception("Lỗi: tenant=%s pipeline=%s", tenant, p)
                rec.update(status="failed", error=f"{type(e).__name__}: {e}")
            rec["seconds"] = round(time.time() - t0, 2)
            results.append(rec)
    return results


def _jobs_command(args) -> int:
    import json
    import signal
    import threading

    from etl.jobs.config import make_queue, make_store
    from etl.jobs.service import resubmit, submit_job
    from etl.jobs.worker import Worker, WorkerConfig

    store = make_store()
    if args.cmd == "init-db":
        store.init_db()
        print("Đã tạo bảng jobs, job_logs")
        return 0
    if args.cmd == "submit":
        jid = submit_job(store, make_queue(), args.tenant, load_raw(args.pipeline), run_date=args.date,
                         max_attempts=args.max_attempts, job_id=args.job_id)
        print(jid)
        return 0
    if args.cmd == "job":
        job = store.get(args.job_id)
        if not job:
            print("Không có job này")
            return 1
        print(json.dumps({k: v for k, v in job.items() if k != "config"}, indent=2, default=str, ensure_ascii=False))
        for r in store.logs(args.job_id):
            print(f"{r['ts']} {r['level']:7} {r['message']}")
        return 0 if job["status"] == "succeeded" else 2
    if args.cmd == "dlq":
        q = make_queue()
        if args.retry:
            ok = resubmit(store, q, args.retry)
            print("Đã đưa lại vào hàng đợi" if ok else "Không chạy lại được (job không ở trạng thái failed/dead)")
            return 0 if ok else 1
        for d in q.dead_letters():
            print(d)
        print(q.sizes())
        return 0
    # worker
    cfg = WorkerConfig(**({"worker_id": args.worker_id} if args.worker_id else {}))
    w = Worker(store, make_queue(visibility_timeout=cfg.lease_seconds * 1.5), cfg)
    if args.once:
        w.maybe_sweep(force=True)
        return 0 if w.run_once() else 1
    stop = threading.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):   # SIGTERM = Cloud Run/Docker tắt: xong job đang chạy rồi dừng
        signal.signal(sig, lambda *_: stop.set())
    w.run_forever(stop)
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="etl")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    r = sub.add_parser("run"); r.add_argument("pipeline"); r.add_argument("--tenant", required=True)
    r.add_argument("--run-id", default="")
    v = sub.add_parser("validate"); v.add_argument("pipeline")
    ra = sub.add_parser("run-all"); ra.add_argument("tenants_file")
    sub.add_parser("init-db")
    sm = sub.add_parser("submit"); sm.add_argument("pipeline"); sm.add_argument("--tenant", required=True)
    sm.add_argument("--job-id"); sm.add_argument("--date", type=date.fromisoformat, default=None)
    sm.add_argument("--max-attempts", type=int, default=5)
    wk = sub.add_parser("worker"); wk.add_argument("--once", action="store_true"); wk.add_argument("--worker-id")
    jb = sub.add_parser("job"); jb.add_argument("job_id")
    dl = sub.add_parser("dlq"); dl.add_argument("--retry", metavar="JOB_ID")
    for p in (r, ra):
        p.add_argument("--date", type=date.fromisoformat, default=date.today())
    args = ap.parse_args(argv)
    if args.cmd == "worker":
        from etl.core.logging import setup_logging
        setup_logging()   # worker ghi log JSON (ETL_LOG_FORMAT=text để đọc bằng mắt)
    else:
        logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    if args.cmd in {"init-db", "submit", "worker", "job", "dlq"}:
        return _jobs_command(args)
    if args.cmd == "list":
        for kind, names in registry.available().items():
            print(f"{kind:12} {', '.join(names)}")
        return 0
    if args.cmd == "validate":
        try:
            validate_config(load_raw(args.pipeline))
        except ConfigError as e:
            print(e)
            return 1
        print("Cấu hình hợp lệ")
        return 0
    if args.cmd == "run":
        print(run_one(args.pipeline, args.tenant, args.date, args.run_id))
        return 0
    results = run_all(args.tenants_file, args.date)
    for rec in results:
        print(rec)
    return 1 if any(x["status"] != "ok" for x in results) else 0


if __name__ == "__main__":
    sys.exit(main())
