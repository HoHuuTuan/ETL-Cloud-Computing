"""Test tích hợp: dùng PostgreSQL/MySQL + MinIO thật.
Cần biến môi trường SOURCE_DB_URL, MINIO_*  (xem .env.example). Không kết nối được -> skip."""
import os

import pytest
from sqlalchemy import create_engine, text

from etl.core.storage import get_minio_client

pytestmark = pytest.mark.integration


@pytest.fixture(scope="session")
def db_url():
    url = os.environ.get("SOURCE_DB_URL")
    if not url:
        pytest.skip("chưa đặt SOURCE_DB_URL")
    try:
        with create_engine(url).connect() as c:
            c.execute(text("SELECT 1"))
    except Exception as e:  # noqa: BLE001
        pytest.skip(f"không kết nối được DB: {e}")
    return url


@pytest.fixture(scope="session")
def minio_client():
    if not os.environ.get("MINIO_ENDPOINT"):
        pytest.skip("chưa đặt MINIO_ENDPOINT")
    c = get_minio_client()
    try:
        c.list_buckets()
    except Exception as e:  # noqa: BLE001
        pytest.skip(f"không kết nối được MinIO: {e}")
    return c


@pytest.fixture(scope="session")
def seeded(db_url, minio_client):
    from etl.devtools.seed import seed
    seed(db_url, minio_client)
