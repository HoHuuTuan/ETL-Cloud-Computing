"""Đọc file YAML pipeline.

- ${BIEN_MOI_TRUONG} hoặc ${BIEN:-mac_dinh}  -> lấy từ biến môi trường (để mật khẩu ngoài file).
- {{tenant_id}}, {{run_date}}                 -> thay theo lần chạy (dùng cho tên object, thư mục...).
"""
from __future__ import annotations

import os
import re
from datetime import date

import yaml

_ENV = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}")


def _fix_key(k):
    return {True: "on", False: "off"}.get(k, k) if isinstance(k, bool) else k


def _walk(obj, fn):
    if isinstance(obj, str):
        return fn(obj)
    if isinstance(obj, list):
        return [_walk(x, fn) for x in obj]
    if isinstance(obj, dict):
        # YAML 1.1: khoá `on:` bị đọc thành True -> trả về đúng chuỗi "on" (tham số của join)
        return {_fix_key(k): _walk(v, fn) for k, v in obj.items()}
    return obj


def expand_env(obj):
    def sub(s):
        def rep(m):
            val = os.environ.get(m.group(1), m.group(2))
            if val is None:
                raise ValueError(f"Thiếu biến môi trường: {m.group(1)}")
            return val
        return _ENV.sub(rep, s)
    return _walk(obj, sub)


def render(obj, tenant_id: str, run_date: date):
    def sub(s):
        return s.replace("{{tenant_id}}", tenant_id).replace("{{run_date}}", run_date.isoformat())
    return _walk(obj, sub)


def load_pipeline_config(path: str, tenant_id: str, run_date: date) -> dict:
    with open(path, encoding="utf-8") as f:
        cfg = yaml.safe_load(f)
    return render(expand_env(cfg), tenant_id, run_date)


def load_raw(path: str) -> dict:
    """Đọc YAML, chưa thay ${ENV} / {{...}} (dùng để kiểm tra hợp đồng như frontend gửi lên)."""
    with open(path, encoding="utf-8") as f:
        return _walk(yaml.safe_load(f), lambda s: s)
