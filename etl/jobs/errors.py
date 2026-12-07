"""Phân loại lỗi: tạm thời (thử lại được) hay vĩnh viễn (thử lại cũng vô ích)."""
from __future__ import annotations


def is_transient(exc: BaseException) -> bool:
    """True = lỗi có thể tự hết (mạng, DB/MinIO tạm thời không phản hồi, 429/5xx) -> worker retry với backoff.
    False = lỗi do cấu hình/dữ liệu/quyền (ValueError, KeyError, thiếu file, 4xx...) -> báo failed ngay, không retry.
    Một exception có thể tự khai báo bằng thuộc tính `transient`."""
    explicit = getattr(exc, "transient", None)
    if isinstance(explicit, bool):
        return explicit

    import requests
    from sqlalchemy.exc import DBAPIError, OperationalError

    if isinstance(exc, MemoryError):
        return False  # thử lại trên cùng cỡ worker vẫn hết bộ nhớ
    if isinstance(exc, (requests.RequestException, OperationalError)):
        return True
    if isinstance(exc, DBAPIError):
        return bool(exc.connection_invalidated)
    try:
        from minio.error import S3Error
        if isinstance(exc, S3Error):
            return exc.code not in {"NoSuchKey", "NoSuchBucket", "AccessDenied", "InvalidAccessKeyId",
                                    "SignatureDoesNotMatch", "InvalidBucketName"}
    except ImportError:  # pragma: no cover
        pass
    try:
        from urllib3.exceptions import HTTPError as Urllib3Error
        if isinstance(exc, Urllib3Error):
            return True
    except ImportError:  # pragma: no cover
        pass
    if isinstance(exc, (FileNotFoundError, PermissionError, IsADirectoryError, NotADirectoryError)):
        return False
    if isinstance(exc, (ConnectionError, TimeoutError)):
        return True
    return False
