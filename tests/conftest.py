from datetime import date
from io import BytesIO

import pandas as pd
import pytest

from etl.core.base import RunContext


class FakeResponse:
    def __init__(self, data): self._d = data
    def read(self): return self._d
    def close(self): pass
    def release_conn(self): pass


class FakeMinio:
    """Giả lập MinIO trong bộ nhớ -> test không cần server."""
    def __init__(self):
        self.objects, self.buckets = {}, set()
    def bucket_exists(self, b): return b in self.buckets
    def make_bucket(self, b): self.buckets.add(b)
    def put_object(self, bucket, name, data, length, content_type=""):
        assert bucket in self.buckets, "bucket phải tồn tại"
        self.objects[(bucket, name)] = data.read()
        assert len(self.objects[(bucket, name)]) == length
    def get_object(self, bucket, name):
        return FakeResponse(self.objects[(bucket, name)])


@pytest.fixture
def ctx():
    return RunContext(tenant_id="acme", run_date=date(2026, 11, 7))


@pytest.fixture
def minio():
    return FakeMinio()


@pytest.fixture
def orders():
    return pd.DataFrame({
        "order_id": [1, 2, 2, 3, 4],
        "customer_id": [10, 11, 11, 12, 10],
        "amount": ["100.5", "200", "200", None, "50"],
        "status": ["paid", "paid", "paid", "cancelled", "paid"],
        "created_at": ["2026-01-01", "2026-01-02", "2026-01-02", "2026-01-03", "2026-02-01"],
    })


@pytest.fixture
def customers():
    return pd.DataFrame({"customer_id": [10, 11, 12], "name": ["An", "Binh", "Chi"]})
