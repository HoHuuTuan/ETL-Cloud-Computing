"""CLI:
  python -m etl.cli list
  python -m etl.cli validate pipelines/orders_revenue.yaml
  python -m etl.cli run pipelines/orders_revenue.yaml --tenant acme [--date 2026-11-07] [--run-id r1]
  python -m etl.cli run-all tenants.yaml [--date ...]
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


def run_one(pipeline_path: str, tenant: str, run_date: date, run_id: str = "") -> str:
    ctx = RunContext(tenant_id=tenant, run_date=run_date, run_id=run_id)
    cfg = load_pipeline_config(pipeline_path, tenant, run_date)
    validate_config(cfg)  # lỗi cấu hình báo rõ từng đường dẫn, trước khi chạm vào dữ liệu
    return Pipeline.from_config(cfg).run(ctx)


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


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="etl")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    r = sub.add_parser("run"); r.add_argument("pipeline"); r.add_argument("--tenant", required=True)
    r.add_argument("--run-id", default="")
    v = sub.add_parser("validate"); v.add_argument("pipeline")
    ra = sub.add_parser("run-all"); ra.add_argument("tenants_file")
    for p in (r, ra):
        p.add_argument("--date", type=date.fromisoformat, default=date.today())
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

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
