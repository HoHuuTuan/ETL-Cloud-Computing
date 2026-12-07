from datetime import date
from io import BytesIO

import pandas as pd
import pytest

from etl.cli import run_one
from etl.core import registry
from etl.core.base import RunContext
from etl.core.config import load_pipeline_config
from etl.core.pipeline import Pipeline

pytestmark = pytest.mark.integration
CTX = RunContext("acme", date(2026, 11, 7))


def test_sql_extractor_real_db_filters_by_tenant(seeded, db_url):
    ex = registry.create("extractor", "sql", url=db_url,
                         query="SELECT * FROM orders WHERE tenant_id = :tenant_id")
    df = ex.extract(CTX)
    assert len(df) == 6 and set(df["tenant_id"]) == {"acme"}


def test_minio_loader_then_extractor_roundtrip(seeded, minio_client):
    df = pd.DataFrame({"a": [1, 2], "b": ["x", "y"]})
    uri = registry.create("loader", "parquet_minio", bucket="curated", dataset="rt").load(df, CTX)
    assert uri == "s3://curated/acme/2026/11/07/rt.parquet"
    back = registry.create("extractor", "minio", bucket="curated",
                           object_name="acme/2026/11/07/rt.parquet").extract(CTX)
    pd.testing.assert_frame_equal(back, df)


def test_full_pipeline_orders_revenue(seeded, minio_client):
    uri = run_one("pipelines/orders_revenue.yaml", "acme", date(2026, 11, 7))
    assert uri == "s3://curated/acme/2026/11/07/revenue_by_customer.parquet"
    resp = minio_client.get_object("curated", "acme/2026/11/07/revenue_by_customer.parquet")
    out = pd.read_parquet(BytesIO(resp.read()))
    got = dict(zip(out["customer_name"], out["revenue"]))
    # order 2 trùng -> 1 lần; order 3 bị huỷ + amount null -> loại
    assert got == {"An": 150.5, "Binh": 275.0}


def test_tenant_isolation_in_output(seeded, minio_client):
    run_one("pipelines/orders_revenue.yaml", "globex", date(2026, 11, 7))
    resp = minio_client.get_object("curated", "globex/2026/11/07/revenue_by_customer.parquet")
    out = pd.read_parquet(BytesIO(resp.read()))
    assert set(out["customer_name"]) == {"Dung", "Em"}


def test_full_pipeline_orders_revenue_on_duckdb(seeded, minio_client):
    pytest.importorskip("duckdb")
    cfg = load_pipeline_config("pipelines/orders_revenue.yaml", "acme", date(2026, 11, 7))
    events = []
    result = Pipeline.from_config(cfg).run_detailed(CTX, on_event=events.append, engine_override="duckdb")
    uri = result.path
    assert result.engine == "duckdb" and result.bytes_in > 0 and result.bytes_out > 0
    assert any(e["event"] == "engine_selected" and e["engine"] == "duckdb" for e in events)
    assert uri == "s3://curated/acme/2026/11/07/revenue_by_customer.parquet"
    resp = minio_client.get_object("curated", "acme/2026/11/07/revenue_by_customer.parquet")
    out = pd.read_parquet(BytesIO(resp.read()))
    assert dict(zip(out["customer_name"], out["revenue"])) == {"An": 150.5, "Binh": 275.0}


def test_full_pipeline_orders_revenue_on_spark(seeded, minio_client, monkeypatch):
    pytest.importorskip("pyspark")
    monkeypatch.setenv("ETL_DEFAULT_TENANT_PLAN", "pro")
    cfg = load_pipeline_config("pipelines/orders_revenue.yaml", "acme", date(2026, 11, 7))
    events = []
    result = Pipeline.from_config(cfg).run_detailed(CTX, on_event=events.append, engine_override="spark")
    uri = result.path
    assert result.engine == "spark" and result.bytes_in > 0 and result.bytes_out > 0
    assert any(e["event"] == "engine_selected" and e["engine"] == "spark" for e in events)
    assert uri == "s3://curated/acme/2026/11/07/revenue_by_customer.parquet"
    resp = minio_client.get_object("curated", "acme/2026/11/07/revenue_by_customer.parquet")
    out = pd.read_parquet(BytesIO(resp.read()))
    assert dict(zip(out["customer_name"], out["revenue"])) == {"An": 150.5, "Binh": 275.0}
