"""Log có cấu trúc (JSON) kèm ngữ cảnh job_id, tenant_id... để truy vết (Giai đoạn 2 – observability).

    from etl.core import logging as elog
    elog.setup_logging()                       # ETL_LOG_FORMAT=json (mặc định) | text
    with elog.bound(job_id="j1", tenant_id="acme"):
        logging.getLogger("etl").info("bắt đầu", extra={"rows": 10})
-> {"ts": "...", "level": "INFO", "logger": "etl", "msg": "bắt đầu", "job_id": "j1", "tenant_id": "acme", "rows": 10}
"""
from __future__ import annotations

import contextvars
import json
import logging
import os
import sys
from contextlib import contextmanager
from datetime import datetime, timezone

_ctx: contextvars.ContextVar[dict] = contextvars.ContextVar("etl_log_ctx", default={})
_STD = set(vars(logging.LogRecord("", 0, "", 0, "", (), None))) | {"message", "asctime", "taskName"}


@contextmanager
def bound(**fields):
    """Gắn các trường vào mọi dòng log phát sinh trong khối with."""
    token = _ctx.set({**_ctx.get(), **fields})
    try:
        yield
    finally:
        _ctx.reset(token)


def current_context() -> dict:
    return dict(_ctx.get())


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        out = {
            "ts": datetime.fromtimestamp(record.created, timezone.utc).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
            **_ctx.get(),
        }
        for k, v in record.__dict__.items():
            if k not in _STD and not k.startswith("_"):
                out[k] = v
        if record.exc_info:
            out["exc"] = self.formatException(record.exc_info)
        return json.dumps(out, ensure_ascii=False, default=str)


def setup_logging(level: str | None = None, fmt: str | None = None) -> None:
    fmt = (fmt or os.environ.get("ETL_LOG_FORMAT", "json")).lower()
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(JsonFormatter() if fmt == "json"
                         else logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel((level or os.environ.get("ETL_LOG_LEVEL", "INFO")).upper())
