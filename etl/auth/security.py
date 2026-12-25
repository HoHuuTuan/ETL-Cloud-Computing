
from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import os
import secrets
from datetime import datetime, timedelta, timezone

import jwt

log = logging.getLogger(__name__)

_ALGO = "pbkdf2_sha256"
_ITERATIONS = 600_000   # mức OWASP khuyến nghị cho PBKDF2-SHA256


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode("ascii")


def hash_password(password: str, iterations: int | None = None) -> str:
    """Trả về 'pbkdf2_sha256$<vòng lặp>$<salt>$<hash>'."""
    iterations = iterations or _ITERATIONS
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"{_ALGO}${iterations}${_b64(salt)}${_b64(dk)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iters, salt, expected = stored.split("$")
        if algo != _ALGO:
            return False
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), base64.b64decode(salt), int(iters))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(_b64(dk), expected)


# Dùng khi email không tồn tại: vẫn chạy verify để thời gian phản hồi giống nhau (khó dò email đã đăng ký).
DUMMY_HASH = hash_password(secrets.token_urlsafe(16))

_secret: str | None = None


def _jwt_secret() -> str:
    global _secret
    env = os.environ.get("AUTH_JWT_SECRET")
    if env:
        return env
    if _secret is None:
        _secret = secrets.token_urlsafe(48)
        log.warning("Chưa đặt AUTH_JWT_SECRET: dùng khoá ngẫu nhiên, token sẽ mất hiệu lực khi khởi động lại API.")
    return _secret


def _ttl_minutes(remember: bool = False) -> int:
    if remember:  # "Ghi nhớ đăng nhập": phiên dài hơn (mặc định 30 ngày)
        return int(os.environ.get("AUTH_REMEMBER_TTL_MINUTES", str(30 * 24 * 60)))
    return int(os.environ.get("AUTH_TOKEN_TTL_MINUTES", "480"))


def create_token(user: dict, remember: bool = False) -> tuple[str, int]:
    """JWT chứa sub (user id), tenant_id, role. Trả về (token, số giây hết hạn)."""
    ttl = _ttl_minutes(remember) * 60
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user["id"], "tenant_id": user["tenant_id"], "email": user["email"], "role": user["role"],
        "plan": user.get("plan"), "iat": now, "exp": now + timedelta(seconds=ttl),
    }
    return jwt.encode(payload, _jwt_secret(), algorithm="HS256"), ttl


def decode_token(token: str) -> dict:
    """Ném jwt.InvalidTokenError nếu sai chữ ký hoặc hết hạn."""
    return jwt.decode(token, _jwt_secret(), algorithms=["HS256"], options={"require": ["sub", "tenant_id", "exp"]})
