from io import BytesIO

import pandas as pd

from etl.core.pipeline import Pipeline


def test_end_to_end_csv_to_parquet_minio(tmp_path, minio, orders, customers, ctx):
    orders.to_csv(tmp_path / "o.csv", index=False)
    customers.to_csv(tmp_path / "c.csv", index=False)
    cfg = {
        "extract": {"type": "csv", "params": {"path": str(tmp_path / "o.csv")}},
        "transform": [
            {"type": "drop_duplicates"},
            {"type": "cast_types", "params": {"columns": {"amount": "float"}}},
            {"type": "handle_nulls", "params": {"drop_subset": ["amount"]}},
            {"type": "filter_rows", "params": {"conditions": [{"column": "status", "op": "eq", "value": "paid"}]}},
            {"type": "join", "params": {"right": {"type": "csv", "params": {"path": str(tmp_path / "c.csv")}},
                                        "on": "customer_id"}},
            {"type": "aggregate", "params": {"group_by": ["name"], "aggs": {"total": ["amount", "sum"]}}},
            {"type": "rename_columns", "params": {"mapping": {"name": "customer"}}},
        ],
        "load": {"type": "parquet_minio", "params": {"bucket": "curated", "dataset": "revenue", "client": minio}},
    }
    uri = Pipeline.from_config(cfg).run(ctx)
    assert uri == "s3://curated/acme/2026/11/07/revenue.parquet"
    out = pd.read_parquet(BytesIO(minio.objects[("curated", "acme/2026/11/07/revenue.parquet")]))
    assert dict(zip(out["customer"], out["total"])) == {"An": 150.5, "Binh": 200.0}
