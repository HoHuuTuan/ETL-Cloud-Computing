"""Tạo MinIO client từ tham số hoặc biến môi trường."""
from __future__ import annotations

import os


def get_minio_client(endpoint=None, access_key=None, secret_key=None, secure=None):
    from minio import Minio  # import trễ để test không cần kết nối
    endpoint = endpoint or os.environ["MINIO_ENDPOINT"]
    access_key = access_key or os.environ["MINIO_ACCESS_KEY"]
    secret_key = secret_key or os.environ["MINIO_SECRET_KEY"]
    if secure is None:
        secure = os.environ.get("MINIO_SECURE", "false").lower() == "true"
    return Minio(endpoint, access_key=access_key, secret_key=secret_key, secure=secure)


def resolve_client(params: dict):
    """Ưu tiên client được truyền sẵn (dùng khi test), nếu không thì tạo mới."""
    return params.get("client") or get_minio_client(
        params.get("endpoint"), params.get("access_key"),
        params.get("secret_key"), params.get("secure"))
