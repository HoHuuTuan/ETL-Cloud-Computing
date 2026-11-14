"""Nạp dữ liệu mẫu cho môi trường dev: python -m etl.devtools.seed

- DB nguồn (SOURCE_DB_URL): bảng orders cho 2 tenant (acme, globex), có trùng + null để thử transform.
- MinIO: bucket raw (customers/<tenant>.csv) và bucket curated (rỗng, đích ghi Parquet).
"""
from __future__ import annotations

import os
from io import BytesIO

import pandas as pd
from sqlalchemy import create_engine

from etl.core.storage import get_minio_client

ORDERS = pd.DataFrame({
    "tenant_id":   ["acme"] * 6 + ["globex"] * 3,
    "order_id":    [1, 2, 2, 3, 4, 5, 1, 2, 3],
    "customer_id": [10, 11, 11, 12, 10, 11, 20, 21, 20],
    "amount":      [100.5, 200.0, 200.0, None, 50.0, 75.0, 300.0, 120.0, 80.0],
    "status":      ["paid", "paid", "paid", "cancelled", "paid", "paid", "paid", "paid", "refunded"],
    "created_at":  ["2026-11-01", "2026-11-02", "2026-11-02", "2026-11-03",
                    "2026-11-04", "2026-11-05", "2026-11-01", "2026-11-02", "2026-11-03"],
})
CUSTOMERS = {
    "acme":   pd.DataFrame({"customer_id": [10, 11, 12], "name": ["An", "Binh", "Chi"]}),
    "globex": pd.DataFrame({"customer_id": [20, 21], "name": ["Dung", "Em"]}),
}


def seed(db_url: str | None = None, minio_client=None) -> None:
    engine = create_engine(db_url or os.environ["SOURCE_DB_URL"])
    ORDERS.to_sql("orders", engine, if_exists="replace", index=False)
    engine.dispose()

    c = minio_client or get_minio_client()
    for bucket in ("raw", "curated"):
        if not c.bucket_exists(bucket):
            c.make_bucket(bucket)
    for tenant, df in CUSTOMERS.items():
        data = df.to_csv(index=False).encode()
        c.put_object("raw", f"customers/{tenant}.csv", BytesIO(data), len(data), "text/csv")


if __name__ == "__main__":
    seed()
    print("Seed xong: bảng orders + raw/customers/*.csv + bucket curated")
