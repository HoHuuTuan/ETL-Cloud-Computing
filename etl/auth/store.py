from __future__ import annotations

import os
import uuid
from datetime import datetime, timezone

from sqlalchemy import (Boolean, Column, DateTime, ForeignKey, MetaData, String, Table, create_engine, insert, select,
                        update)
from sqlalchemy.exc import IntegrityError

metadata = MetaData()

tenants = Table(
    "tenants", metadata,
    Column("id", String(64), primary_key=True),             # khớp regex tenant_id của RunContext
    Column("name", String(200), nullable=False),
    Column("plan", String(32), nullable=False, default="free"),   # free | pro | enterprise
    Column("created_at", DateTime, nullable=False),
)

users = Table(
    "users", metadata,
    Column("id", String(36), primary_key=True),
    Column("tenant_id", String(64), ForeignKey("tenants.id"), nullable=False, index=True),
    Column("email", String(255), nullable=False, unique=True),   # luôn lưu chữ thường
    Column("password_hash", String(255), nullable=False),        # không bao giờ lưu mật khẩu gốc
    Column("full_name", String(200)),
    Column("role", String(16), nullable=False, default="owner"),  # owner | member
    Column("is_active", Boolean, nullable=False, default=True),
    Column("created_at", DateTime, nullable=False),
    Column("last_login_at", DateTime),
)


class EmailTaken(Exception):
    pass


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def normalize_email(email: str) -> str:
    return email.strip().lower()


class AuthStore:
    def __init__(self, url: str | None = None, engine=None):
        self.engine = engine or create_engine(url, pool_pre_ping=True)

    def init_db(self) -> None:
        metadata.create_all(self.engine)

    def create_user(self, email: str, password_hash: str, full_name: str | None) -> dict:
        """Tạo tenant mới + user owner trong cùng một transaction."""
        now = utcnow()
        tenant_id = "t_" + uuid.uuid4().hex[:12]
        user = {
            "id": str(uuid.uuid4()), "tenant_id": tenant_id, "email": normalize_email(email),
            "password_hash": password_hash, "full_name": full_name, "role": "owner",
            "is_active": True, "created_at": now, "last_login_at": None,
        }
        try:
            with self.engine.begin() as c:
                c.execute(insert(tenants).values(id=tenant_id, name=full_name or user["email"], plan="free",
                                                 created_at=now))
                c.execute(insert(users).values(**user))
        except IntegrityError as e:  # trùng email (unique)
            raise EmailTaken(user["email"]) from e
        return self._with_plan(user, "free")

    def get_by_email(self, email: str) -> dict | None:
        return self._one(users.c.email == normalize_email(email))

    def get_by_id(self, user_id: str) -> dict | None:
        return self._one(users.c.id == user_id)

    def touch_login(self, user_id: str) -> None:
        with self.engine.begin() as c:
            c.execute(update(users).where(users.c.id == user_id).values(last_login_at=utcnow()))

    def _one(self, cond) -> dict | None:
        q = select(users, tenants.c.plan).join(tenants, tenants.c.id == users.c.tenant_id).where(cond)
        with self.engine.connect() as c:
            row = c.execute(q).mappings().first()
        return dict(row) if row else None

    @staticmethod
    def _with_plan(user: dict, plan: str) -> dict:
        return {**user, "plan": plan}


_store: AuthStore | None = None


def get_auth_store() -> AuthStore:
    """Một store cho cả tiến trình API; tạo bảng ở lần dùng đầu tiên."""
    global _store
    if _store is None:
        url = os.environ.get("AUTH_DB_URL") or os.environ.get("JOBS_DB_URL") or "sqlite:///etl_jobs.db"
        _store = AuthStore(url)
        _store.init_db()
    return _store
