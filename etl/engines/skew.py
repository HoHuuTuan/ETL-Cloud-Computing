"""Hash salting helpers for mitigating hot-key skew during distributed aggregation."""
from __future__ import annotations
import hashlib
import pandas as pd


def add_hash_bucket(df: pd.DataFrame, salt_column: str, buckets: int, output_column: str = "__hash_bucket"):
    """Add deterministic bucket based on a high-cardinality salt, NOT the hot grouping key.

    Example: group key tenant_id is hot; use order_id as salt_column so rows of the
    same tenant can be spread across buckets, then perform a second aggregation.
    """
    if salt_column not in df.columns:
        raise ValueError(f"Không tìm thấy cột salt: {salt_column}")
    if not isinstance(buckets, int) or buckets < 2:
        raise ValueError("buckets phải là số nguyên >= 2")
    def bucket(value):
        raw = "<NULL>" if pd.isna(value) else str(value)
        digest = hashlib.sha256(raw.encode("utf-8")).digest()
        return int.from_bytes(digest[:8], "big") % buckets
    result = df.copy()
    result[output_column] = result[salt_column].map(bucket).astype("int32")
    return result


def aggregate_with_hash_salt(df: pd.DataFrame, group_by: list[str], aggs: dict,
                             salt_column: str, buckets: int) -> pd.DataFrame:
    """Run partial and final aggregation while restoring the original grouping keys.

    ``aggs`` uses the pipeline format: ``{output: [source_column, function]}``.
    Average is recombined from partial sums and counts, so salting does not change it.
    """
    salted = add_hash_bucket(df, salt_column, buckets)
    partial_keys = [*group_by, "__hash_bucket"]
    partial = {}
    means = {}
    for out, (column, fn) in aggs.items():
        if fn in {"mean", "avg"}:
            partial[f"__sum_{out}"] = (column, "sum")
            partial[f"__count_{out}"] = (column, "count")
            means[out] = (f"__sum_{out}", f"__count_{out}")
        else:
            if fn not in {"sum", "count", "min", "max"}:
                raise ValueError(f"Unsupported salted aggregate: {fn}")
            partial[out] = (column, fn)
    first = salted.groupby(partial_keys, as_index=False, dropna=False).agg(
        **{name: pd.NamedAgg(column=column, aggfunc=fn) for name, (column, fn) in partial.items()}
    )
    second = {}
    for out, (_, fn) in aggs.items():
        if out in means:
            sum_col, count_col = means[out]
            second[f"__sum_{out}"] = (sum_col, "sum")
            second[f"__count_{out}"] = (count_col, "sum")
        elif fn in {"sum", "count"}:
            second[out] = (out, "sum")
        else:
            second[out] = (out, fn)
    result = first.groupby(group_by, as_index=False, dropna=False).agg(
        **{name: pd.NamedAgg(column=column, aggfunc=fn) for name, (column, fn) in second.items()}
    )
    for out, (sum_col, count_col) in means.items():
        result[out] = result[sum_col] / result[count_col].replace(0, pd.NA)
        result = result.drop(columns=[sum_col, count_col])
    return result[[*group_by, *aggs.keys()]]
