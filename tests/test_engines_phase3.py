import pandas as pd
import pytest
from etl.engines.router import EngineRouter
from etl.engines.skew import add_hash_bucket, aggregate_with_hash_salt


def test_router_thresholds_and_tenant_entitlements():
    router = EngineRouter(pandas_max_bytes=100, duckdb_max_bytes=1000)
    assert router.choose(100, "pro").engine == "pandas"
    assert router.choose(101, "pro").engine == "duckdb"
    assert router.choose(1001, "pro").engine == "spark"
    with pytest.raises(PermissionError):
        router.choose(1001, "free")


def test_router_uses_row_count_when_size_is_below_byte_limit():
    router = EngineRouter(pandas_max_bytes=1_000, duckdb_max_bytes=2_000,
                          pandas_max_rows=10, duckdb_max_rows=100)
    assert router.choose(100, "pro", row_count=11).engine == "duckdb"
    assert router.choose(100, "pro", row_count=101).engine == "spark"
    with pytest.raises(PermissionError):
        router.choose(100, "free", row_count=101)


def test_router_bigquery_enterprise_only():
    router = EngineRouter(pandas_max_bytes=10, duckdb_max_bytes=20, large_engine="bigquery")
    assert router.choose(21, "enterprise").engine == "bigquery"
    with pytest.raises(PermissionError):
        router.choose(21, "pro")


def test_router_accounts_for_rows_override_and_plan():
    router = EngineRouter(pandas_max_bytes=10, duckdb_max_bytes=20)
    assert router.choose(5, "free", row_count=3).reason.endswith("3 rows")
    assert router.choose(5, "pro", engine_override="spark").engine == "spark"
    with pytest.raises(PermissionError):
        router.choose(5, "free", engine_override="spark")
    with pytest.raises(ValueError):
        router.choose(5, "free", engine_override="bogus")


def test_tenant_plan_mapping_uses_tenant_id_and_default(monkeypatch):
    monkeypatch.setenv("ETL_TENANT_PLANS", '{"acme":"pro","globex":"enterprise"}')
    monkeypatch.setenv("ETL_DEFAULT_TENANT_PLAN", "free")
    assert EngineRouter.plan_for_tenant("acme") == "pro"
    assert EngineRouter.plan_for_tenant("globex") == "enterprise"
    assert EngineRouter.plan_for_tenant("new-tenant") == "free"
    monkeypatch.setenv("ETL_TENANT_PLANS", "")
    assert EngineRouter.plan_for_tenant("acme") == "free"


def test_tenant_plan_mapping_rejects_malformed_configuration(monkeypatch):
    monkeypatch.setenv("ETL_TENANT_PLANS", '["pro"]')
    with pytest.raises(ValueError, match="map tenant IDs"):
        EngineRouter.plan_for_tenant("acme")


def test_hash_salt_spreads_hot_group_key_deterministically():
    df = pd.DataFrame({"tenant_id": ["one-hot-tenant"] * 100, "order_id": range(100)})
    first = add_hash_bucket(df, "order_id", 8)
    second = add_hash_bucket(df, "order_id", 8)
    assert first["__hash_bucket"].tolist() == second["__hash_bucket"].tolist()
    assert first["__hash_bucket"].nunique() > 1
    assert first["tenant_id"].nunique() == 1


def test_hash_salt_rejects_hot_key_missing_salt_column():
    with pytest.raises(ValueError):
        add_hash_bucket(pd.DataFrame({"tenant_id": ["a"]}), "order_id", 8)


def test_salted_aggregation_matches_unsalted_results():
    df = pd.DataFrame({"tenant": ["hot"] * 100 + ["small"] * 3,
                       "event_id": list(range(103)), "amount": [float(i) for i in range(103)]})
    spec = {"total": ["amount", "sum"], "average": ["amount", "mean"], "n": ["event_id", "count"]}
    actual = aggregate_with_hash_salt(df, ["tenant"], spec, "event_id", 8).sort_values("tenant").reset_index(drop=True)
    expected = df.groupby("tenant", as_index=False).agg(total=("amount", "sum"),
                                                         average=("amount", "mean"), n=("event_id", "count"))
    pd.testing.assert_frame_equal(actual, expected, check_dtype=False)


def test_duckdb_adapter_supported_transformers():
    pytest.importorskip("duckdb")
    from etl.engines.duckdb_engine import DuckDBEngine
    df = pd.DataFrame({"customer": ["A", "A", "B"], "amount": [10, 20, 7],
                       "status": ["paid", "paid", "cancelled"]})
    engine = DuckDBEngine()
    try:
        result = engine.transform(df, [
            {"type": "filter_rows", "params": {"conditions": [{"column": "status", "op": "eq", "value": "paid"}]}},
            {"type": "aggregate", "params": {"group_by": ["customer"], "aggs": {"total": ["amount", "sum"]}}},
            {"type": "rename_columns", "params": {"mapping": {"customer": "customer_name"}}},
        ])
    finally:
        engine.close()
    assert result.to_dict("records") == [{"customer_name": "A", "total": 30}]


def test_duckdb_runs_filter_join_aggregate_and_cast_pipeline():
    pytest.importorskip("duckdb")
    from etl.engines.duckdb_engine import DuckDBEngine
    df = pd.DataFrame({"customer_id": [1, 1, 2, 2], "amount": [10, 10, 5, 7],
                       "status": ["paid", "paid", "paid", "void"]})
    right = pd.DataFrame({"customer_id": [1, 2], "name": ["An", "Binh"]})
    steps = [
        {"type": "drop_duplicates", "params": {"subset": ["customer_id", "amount", "status"]}},
        {"type": "cast_types", "params": {"columns": {"amount": "float"}}},
        {"type": "filter_rows", "params": {"conditions": [{"column": "status", "op": "eq", "value": "paid"}]}},
        {"type": "join", "params": {"on": "customer_id", "how": "left", "_right_dataframe": right}},
        {"type": "aggregate", "params": {"group_by": ["customer_id", "name"], "aggs": {"total": ["amount", "sum"]}}},
        {"type": "rename_columns", "params": {"mapping": {"name": "customer_name"}}},
    ]
    engine = DuckDBEngine()
    try:
        result = engine.transform(df, steps).sort_values("customer_id").reset_index(drop=True)
    finally:
        engine.close()
    assert result.to_dict("records") == [
        {"customer_id": 1, "customer_name": "An", "total": 10.0},
        {"customer_id": 2, "customer_name": "Binh", "total": 5.0},
    ]


def test_spark_adapter_runs_transform_and_closes_owned_session():
    pytest.importorskip("pyspark")
    from etl.engines.spark_engine import SparkEngine
    engine = SparkEngine(master="local[1]", app_name="etl-phase3-test")
    try:
        df = engine.spark.createDataFrame(
            [(1, 10.0, "paid"), (1, 20.0, "paid"), (2, 7.0, "void")],
            ["customer_id", "amount", "status"],
        )
        result = engine.transform(df, [
            {"type": "filter_rows", "params": {"conditions": [{"column": "status", "op": "eq", "value": "paid"}]}},
            {"type": "aggregate", "params": {"group_by": ["customer_id"], "aggs": {"total": ["amount", "sum"]}}},
        ]).orderBy("customer_id").collect()
        assert [(r.customer_id, r.total) for r in result] == [(1, 30.0)]
    finally:
        engine.close()
