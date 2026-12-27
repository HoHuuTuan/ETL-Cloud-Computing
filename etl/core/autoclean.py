"""Helpers for automatic type detection and missing-value handling."""
from __future__ import annotations

import re

import pandas as pd


_LEADING_ZERO = re.compile(r"^[-+]?0\d")
_LONG_NUMBER = re.compile(r"\d{16,}")


def numeric_casts(df: pd.DataFrame, types: dict[str, str], minimum_ratio: float = 0.7) -> dict[str, str]:
    """Return safe numeric casts for text columns with mostly numeric values.

    Keep values that look like identifiers (leading zero or 16+ digits) as text.
    Invalid values in an otherwise numeric column are converted to null by the
    cast step and can then be filled by the missing-value policy.
    """
    casts: dict[str, str] = {}
    for col, typ in types.items():
        if typ != "string":
            continue
        values = df[col].dropna().astype("string").str.strip()
        if values.empty or values.map(lambda value: bool(_LEADING_ZERO.match(value))).any():
            continue
        if values.map(lambda value: bool(_LONG_NUMBER.search(value))).any():
            continue
        numbers = pd.to_numeric(values, errors="coerce")
        if numbers.notna().mean() < minimum_ratio:
            continue
        casts[col] = "int" if numbers.dropna().mod(1).eq(0).all() else "float"
    return casts


def missing_fill_params(
    df: pd.DataFrame,
    types: dict[str, str],
    max_missing_ratio: float = 0.30,
) -> tuple[dict[str, str], dict[str, object]]:
    """Build handle_nulls parameters, leaving columns over the threshold alone."""
    fill_stat: dict[str, str] = {}
    fill: dict[str, object] = {}
    if not len(df):
        return fill_stat, fill

    for col in df.columns:
        missing = int(df[col].isna().sum())
        if not missing or missing / len(df) > max_missing_ratio:
            continue
        typ = types.get(col, "string")
        if typ in ("int", "float"):
            fill_stat[col] = "median"
        elif typ == "bool":
            fill_stat[col] = "mode"
        elif typ in ("date", "datetime"):
            # A date's most common observed value preserves its date type.
            fill_stat[col] = "mode"
        else:
            fill[col] = "Không xác định"
    return fill_stat, fill
