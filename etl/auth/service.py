"""Xử lý đăng ký / đăng nhập (kiểm tra dữ liệu, băm mật khẩu, tạo token). Endpoint nằm trong etl/api.py."""
from __future__ import annotations

import re
from typing import Any

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from etl.auth.security import DUMMY_HASH, create_token, decode_token, hash_password, verify_password
from etl.auth.store import AuthStore, EmailTaken, get_auth_store

_bearer = HTTPBearer(auto_error=False)
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PASSWORD_MIN, PASSWORD_MAX = 8, 128

# ---------- dữ liệu vào: nhận "thô" để tự kiểm tra và trả thông báo tiếng Việt ----------


class RegisterRequest(BaseModel):
    full_name: Any = None
    email: Any = None
    password: Any = None
    confirm_password: Any = None
    accept_terms: Any = False


class LoginRequest(BaseModel):
    email: Any = None
    password: Any = None
    remember: Any = False


class UserOut(BaseModel):
    id: str
    email: str
    full_name: str | None
    tenant_id: str
    role: str
    plan: str


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut


def _fail(code: int, msg: str):
    raise HTTPException(code, msg)


def _text(v) -> str:
    return v if isinstance(v, str) else ""


def _truthy(v) -> bool:
    return v is True or (isinstance(v, str) and v.lower() in ("true", "on", "1", "yes"))


def _clean_email(v) -> str:
    return _text(v).strip().lower()


def validate_register(req: RegisterRequest) -> tuple[str, str, str | None]:
    """Trả về (email, mật khẩu, họ tên) đã chuẩn hoá, hoặc ném HTTP 422 kèm lý do."""
    email, password = _clean_email(req.email), _text(req.password)
    full_name = _text(req.full_name).strip() or None
    if not email or not password:
        _fail(422, "Vui lòng nhập email và mật khẩu.")
    if len(email) > 255 or not _EMAIL_RE.match(email):
        _fail(422, "Email không hợp lệ.")
    if full_name and len(full_name) > 200:
        _fail(422, "Họ và tên tối đa 200 ký tự.")
    if len(password) < PASSWORD_MIN:
        _fail(422, f"Mật khẩu phải có ít nhất {PASSWORD_MIN} ký tự.")
    if len(password) > PASSWORD_MAX:
        _fail(422, f"Mật khẩu tối đa {PASSWORD_MAX} ký tự.")
    if password != _text(req.confirm_password):
        _fail(422, "Mật khẩu nhập lại không khớp.")
    if not _truthy(req.accept_terms):
        _fail(422, "Bạn cần đồng ý với điều khoản sử dụng.")
    return email, password, full_name


def _user_out(u: dict) -> UserOut:
    return UserOut(id=u["id"], email=u["email"], full_name=u.get("full_name"), tenant_id=u["tenant_id"],
                   role=u["role"], plan=u.get("plan") or "free")


def _token_out(u: dict, remember: bool = False) -> TokenOut:
    token, ttl = create_token(u, remember=remember)
    return TokenOut(access_token=token, expires_in=ttl, user=_user_out(u))


# ---------- xử lý, được gọi từ các endpoint trong etl/api.py ----------


def register_user(req: RegisterRequest, store: AuthStore) -> TokenOut:
    """Tạo tài khoản + tenant riêng (gói free), trả token để đăng nhập luôn."""
    email, password, full_name = validate_register(req)
    try:
        user = store.create_user(email, hash_password(password), full_name)
    except EmailTaken:
        _fail(status.HTTP_409_CONFLICT, "Email đã được đăng ký.")
    return _token_out(user)


def login_user(req: LoginRequest, store: AuthStore) -> TokenOut:
    email, password = _clean_email(req.email), _text(req.password)
    if not email or not password:
        _fail(422, "Vui lòng nhập email và mật khẩu.")
    user = store.get_by_email(email) if len(email) <= 255 else None
    # vẫn băm khi không có user để thời gian phản hồi như nhau (khó dò email đã đăng ký)
    ok = verify_password(password[:PASSWORD_MAX], user["password_hash"] if user else DUMMY_HASH)
    if not user or not ok:
        _fail(status.HTTP_401_UNAUTHORIZED, "Email hoặc mật khẩu không đúng.")
    if not user["is_active"]:
        _fail(status.HTTP_403_FORBIDDEN, "Tài khoản đã bị khoá.")
    store.touch_login(user["id"])
    return _token_out(user, remember=_truthy(req.remember))


def current_user(cred: HTTPAuthorizationCredentials | None = Depends(_bearer),
                 store: AuthStore = Depends(get_auth_store)) -> dict:
    """Dependency cho các API cần đăng nhập: đọc 'Authorization: Bearer <token>'.
    Dùng user['tenant_id'] để lọc dữ liệu theo tenant."""
    unauthorized = HTTPException(status.HTTP_401_UNAUTHORIZED, "Chưa đăng nhập hoặc phiên đã hết hạn.",
                                 headers={"WWW-Authenticate": "Bearer"})
    if cred is None:
        raise unauthorized
    try:
        claims = decode_token(cred.credentials)
    except jwt.InvalidTokenError:
        raise unauthorized from None
    user = store.get_by_id(claims["sub"])
    if not user or not user["is_active"] or user["tenant_id"] != claims["tenant_id"]:
        raise unauthorized
    return user


def user_out(u: dict) -> UserOut:
    return _user_out(u)
