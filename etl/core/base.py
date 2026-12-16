"""Giao diện chung cho mọi module ETL.

Ba loại module cùng kế thừa `Step` (cùng cách khởi tạo: **params, cùng validate()),
chỉ khác phương thức nghiệp vụ:
    Extractor.extract(ctx)        -> DataFrame
    Transformer.transform(df,ctx) -> DataFrame
    Loader.load(df, ctx)          -> str (đường dẫn đã ghi)
"""
from __future__ import annotations

import re
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import date

import pandas as pd

_TENANT_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


@dataclass(frozen=True)
class RunContext:
    """Thông tin của một lần chạy, truyền xuyên suốt pipeline."""
    tenant_id: str
    run_date: date = field(default_factory=date.today)
    run_id: str = ""
    tenant_plan: str | None = None

    def __post_init__(self):
        # chặn path traversal / ký tự lạ vì tenant_id đi vào đường dẫn object
        if not _TENANT_RE.match(self.tenant_id or ""):
            raise ValueError(f"tenant_id không hợp lệ: {self.tenant_id!r}")
        if not _TENANT_RE.match(self.run_id or "x"):
            raise ValueError(f"run_id không hợp lệ: {self.run_id!r}")
        if self.tenant_plan is not None and not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]*", self.tenant_plan):
            raise ValueError(f"tenant_plan không hợp lệ: {self.tenant_plan!r}")


class Step(ABC):
    kind: str = "step"   # extractor | transformer | loader
    name: str = ""       # tên đăng ký trong registry

    def __init__(self, **params):
        self.params = params
        self.validate()

    def validate(self) -> None:
        """Kiểm tra tham số khi khởi tạo (fail sớm). Ghi đè nếu cần."""

    def _require(self, *keys: str) -> None:
        def empty(v):
            return v is None or (hasattr(v, "__len__") and not isinstance(v, pd.DataFrame) and len(v) == 0)
        missing = [k for k in keys if empty(self.params.get(k))]
        if missing:
            raise ValueError(f"{self.kind} '{self.name}' thiếu tham số: {missing}")

    def __repr__(self):
        return f"<{self.kind}:{self.name}>"


class Extractor(Step):
    kind = "extractor"

    @abstractmethod
    def extract(self, ctx: RunContext) -> pd.DataFrame: ...


class Transformer(Step):
    kind = "transformer"

    @abstractmethod
    def transform(self, df: pd.DataFrame, ctx: RunContext) -> pd.DataFrame: ...


class Loader(Step):
    kind = "loader"

    @abstractmethod
    def load(self, df: pd.DataFrame, ctx: RunContext) -> str: ...
