"""Làm sạch giá trị văn bản, dùng chung cho cast_types và normalize_values.

Giữ cùng hành vi với frontend (frontend/src/lib/engine.js: cleanText, fromDecimalComma, fromDayFirst)
để kết quả chạy trong trình duyệt và trên máy chủ giống nhau.
"""
from __future__ import annotations

import re

import pandas as pd

_SPACES = re.compile(r"[ \t\u00a0]+")
_DAY_FIRST = re.compile(r"^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(.*)$")


def _clean_one(v: str, na: frozenset[str]):
    s = _SPACES.sub(" ", v.strip())
    return None if s == "" or s in na else s


def clean_text(s: pd.Series, na_values=(), strip: bool = True) -> pd.Series:
    """Bỏ khoảng trắng thừa; chuỗi rỗng hoặc ký hiệu thiếu ('N/A', 'null'...) -> NA.
    Giá trị không phải chuỗi (số, bool, ngày) giữ nguyên."""
    na = frozenset(na_values or ())
    if not strip and not na:
        return s
    if s.dtype == object:
        return s.map(lambda v: _clean_one(v, na) if isinstance(v, str) else v)
    if pd.api.types.is_string_dtype(s):
        out = s.astype("string")
        out = out.str.strip().str.replace(_SPACES, " ", regex=True)
        return out.mask(out.eq("") | out.isin(list(na)))
    return s


def from_decimal_comma(s: pd.Series) -> pd.Series:
    """'1.234,5' -> '1234.5' (số kiểu Việt Nam)."""
    return s.astype("string").str.replace(".", "", regex=False).str.replace(",", ".", regex=False)


def from_day_first(s: pd.Series) -> pd.Series:
    """'29/11/2026 08:30' -> '2026-11-29 08:30' (ngày trước, tháng sau)."""
    def fix(m):
        return f"{m[3]}-{int(m[2]):02d}-{int(m[1]):02d}{m[4]}"
    return s.astype("string").str.replace(_DAY_FIRST, fix, regex=True)
