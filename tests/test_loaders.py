from datetime import date
from io import BytesIO

import pandas as pd
import pytest

from etl.core import registry
from etl.core.base import RunContext


def mk(**p):
    return registry.create("loader", "parquet_minio", **p)


def test_path_is_tenant_year_month_day(minio, orders, ctx):
    uri = mk(bucket="curated", dataset="orders", client=minio).load(orders, ctx)
    assert uri == "s3://curated/acme/2026/11/07/orders.parquet"
    assert ("curated", "acme/2026/11/07/orders.parquet") in minio.objects


def test_zero_padding_and_run_id_and_prefix(minio, orders):
    c = RunContext(tenant_id="t-1", run_date=date(2026, 1, 5), run_id="r42")
    uri = mk(bucket="b", prefix="/silver/", client=minio).load(orders, c)
    assert uri == "s3://b/silver/t-1/2026/01/05/data-r42.parquet"


def test_roundtrip_preserves_data_and_types(minio, ctx):
    df = pd.DataFrame({"i": pd.array([1, None], dtype="Int64"), "f": [1.5, 2.5],
                       "t": pd.to_datetime(["2026-01-01", "2026-01-02"]), "s": ["a", "b"]})
    mk(bucket="b", client=minio).load(df, ctx)
    back = pd.read_parquet(BytesIO(minio.objects[("b", "acme/2026/11/07/data.parquet")]))
    pd.testing.assert_frame_equal(back, df, check_dtype=False)


def test_creates_bucket_if_missing(minio, orders, ctx):
    assert "new" not in minio.buckets
    mk(bucket="new", client=minio).load(orders, ctx)
    assert "new" in minio.buckets


def test_tenants_are_isolated(minio, orders):
    for t in ("a", "b"):
        mk(bucket="x", client=minio).load(orders, RunContext(t, date(2026, 11, 7)))
    keys = {k for _, k in minio.objects}
    assert keys == {"a/2026/11/07/data.parquet", "b/2026/11/07/data.parquet"}


def test_partitioned_output_and_max_rows_per_file(minio, ctx):
    df = pd.DataFrame({"region": ["north", "north", "north", "south", "south"],
                       "value": [1, 2, 3, 4, 5]})
    uri = mk(bucket="partitioned", dataset="events", partition_by=["region"],
             max_rows_per_file=2, client=minio).load(df, ctx)
    keys = sorted(key for bucket, key in minio.objects if bucket == "partitioned")
    assert uri == "s3://partitioned/acme/2026/11/07/events/"
    assert keys == [
        "acme/2026/11/07/events/region=north/part-00000-00000.parquet",
        "acme/2026/11/07/events/region=north/part-00000-00001.parquet",
        "acme/2026/11/07/events/region=south/part-00001-00000.parquet",
    ]
    assert all(len(pd.read_parquet(BytesIO(minio.objects[("partitioned", key)]))) <= 2 for key in keys)


def test_requires_bucket():
    with pytest.raises(ValueError):
        mk()
