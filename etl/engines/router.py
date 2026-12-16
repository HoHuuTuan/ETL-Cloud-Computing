"""Configurable engine selection based on size, complexity and tenant plan."""
from __future__ import annotations

from dataclasses import dataclass
import json
import os
from typing import Mapping


@dataclass(frozen=True)
class EngineDecision:
    engine: str
    estimated_bytes: int
    reason: str


class EngineRouter:
    """Select an engine using configurable thresholds and plan entitlements."""

    def __init__(self, pandas_max_bytes=1_000_000_000, duckdb_max_bytes=10_000_000_000,
                 max_engines: Mapping[str, tuple[str, ...]] | None = None, large_engine="spark",
                 pandas_max_rows=20_000_000, duckdb_max_rows=200_000_000):
        if not (0 < pandas_max_bytes <= duckdb_max_bytes and 0 < pandas_max_rows <= duckdb_max_rows):
            raise ValueError("Thresholds must be positive and ordered from Pandas to DuckDB")
        self.pandas_max_bytes = int(pandas_max_bytes)
        self.duckdb_max_bytes = int(duckdb_max_bytes)
        self.pandas_max_rows = int(pandas_max_rows)
        self.duckdb_max_rows = int(duckdb_max_rows)
        self.max_engines = dict(max_engines or {
            "free": ("pandas", "duckdb"),
            "pro": ("pandas", "duckdb", "spark"),
            "enterprise": ("pandas", "duckdb", "spark", "bigquery"),
        })
        if large_engine not in {"spark", "bigquery"}:
            raise ValueError("large_engine must be spark or bigquery")
        self.large_engine = large_engine

    @staticmethod
    def plan_for_tenant(tenant_id: str, default: str | None = None) -> str:
        """Resolve a tenant plan from trusted deployment configuration."""
        raw = os.getenv("ETL_TENANT_PLANS") or "{}"
        try:
            plans = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ValueError("ETL_TENANT_PLANS must be a JSON object") from exc
        if not isinstance(plans, dict) or any(not isinstance(k, str) or not isinstance(v, str)
                                               for k, v in plans.items()):
            raise ValueError("ETL_TENANT_PLANS must map tenant IDs to plan names")
        return plans.get(tenant_id) or default or os.getenv("ETL_DEFAULT_TENANT_PLAN", "free")

    def choose(self, estimated_bytes: int, tenant_plan="free", complexity="normal",
               row_count: int | None = None, engine_override: str | None = None) -> EngineDecision:
        if estimated_bytes < 0 or (row_count is not None and row_count < 0):
            raise ValueError("estimated_bytes and row_count cannot be negative")
        plan = tenant_plan.lower()
        allowed = self.max_engines.get(plan)
        if allowed is None:
            raise ValueError(f"Unknown tenant plan: {tenant_plan}")

        if engine_override is not None:
            preferred = engine_override.strip().lower()
            if preferred not in {"pandas", "duckdb", "spark", "bigquery"}:
                raise ValueError(f"Unknown engine: {engine_override}")
            if preferred not in allowed:
                raise PermissionError(f"Plan {plan} cannot use {preferred}")
            reason = f"Explicit engine selection; {estimated_bytes} bytes"
        elif (estimated_bytes <= self.pandas_max_bytes and
              (row_count is None or row_count <= self.pandas_max_rows) and complexity != "distributed"):
            preferred, reason = "pandas", "Small input fits a single worker"
        elif (estimated_bytes <= self.duckdb_max_bytes and
              (row_count is None or row_count <= self.duckdb_max_rows) and complexity != "distributed"):
            preferred, reason = "duckdb", "Medium input uses local OLAP execution"
        else:
            preferred = self.large_engine
            reason = f"Large input or distributed transform requires {preferred}"

        if preferred not in allowed:
            if preferred in {"spark", "bigquery"}:
                raise PermissionError(
                    f"Plan {plan} cannot use {preferred}; input exceeds DuckDB limit "
                    f"({self.duckdb_max_bytes} bytes)"
                )
            preferred = allowed[0]
            reason += f"; using {preferred} allowed by plan {plan}"
        if row_count is not None:
            reason += f"; {row_count} rows"
        return EngineDecision(preferred, int(estimated_bytes), reason)
