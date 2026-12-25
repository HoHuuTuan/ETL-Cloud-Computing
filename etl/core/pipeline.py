from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from typing import Callable

import pandas as pd
import os

from etl.engines.router import EngineDecision, EngineRouter

from etl.core import registry
from etl.core.base import Extractor, Loader, RunContext, Transformer

log = logging.getLogger("etl.pipeline")

# on_event nhận: {"event": "extract"|"transform"|"load", "step": "<kind:name>", "rows": int, "seconds": float}
EventHook = Callable[[dict], None]


@dataclass
class RunResult:
    path: str
    rows_in: int = 0
    rows_out: int = 0
    bytes_in: int = 0
    bytes_out: int = 0
    events: list[dict] = field(default_factory=list)
    engine: str = "pandas"
    engine_reason: str = ""


class Pipeline:
    def __init__(self, extractor: Extractor, transformers: list[Transformer], loader: Loader):
        self.extractor, self.transformers, self.loader = extractor, transformers, loader

    @classmethod
    def from_config(cls, cfg: dict) -> "Pipeline":
        """cfg = {extract:{type,params}, transform:[{type,params}...], load:{type,params}}"""
        def build(kind, node):
            return registry.create(kind, node["type"], **node.get("params", {}))
        return cls(
            build("extractor", cfg["extract"]),
            [build("transformer", t) for t in cfg.get("transform", [])],
            build("loader", cfg["load"]),
        )

    def run(self, ctx: RunContext) -> str:
        return self.run_detailed(ctx).path

    def run_detailed(self, ctx: RunContext, on_event: EventHook | None = None,
                     engine_override: str | None = None) -> RunResult:
        """Như run() nhưng trả thêm số dòng vào/ra và thời gian từng bước (worker ghi vào job_logs)."""
        result = RunResult(path="")

        def emit(event: str, step, rows: int, t0: float, **metadata):
            ev = {"event": event, "step": repr(step), "rows": rows, "seconds": round(time.time() - t0, 3)}
            ev.update(metadata)
            result.events.append(ev)
            log.info("[%s] %s %s: %d dòng", ctx.tenant_id, event, step, rows, extra=ev)
            if on_event:
                on_event(ev)

        t0 = time.time()
        df: pd.DataFrame = self.extractor.extract(ctx)
        result.rows_in = len(df)
        emit("extract", self.extractor, len(df), t0)

        # Giai đoạn 3: ước lượng footprint sau Extract và chọn engine. Mặc định
        # giữ hành vi cũ (Pandas) cho dữ liệu nhỏ; ngưỡng có thể cấu hình qua ENV.
        estimated_bytes = int(df.memory_usage(index=True, deep=True).sum())
        result.bytes_in = estimated_bytes
        router = EngineRouter(
            pandas_max_bytes=int(os.getenv("ETL_PANDAS_MAX_BYTES", "1000000000")),
            duckdb_max_bytes=int(os.getenv("ETL_DUCKDB_MAX_BYTES", "10000000000")),
            large_engine=os.getenv("ETL_LARGE_ENGINE", "spark"),
            pandas_max_rows=int(os.getenv("ETL_PANDAS_MAX_ROWS", "20000000")),
            duckdb_max_rows=int(os.getenv("ETL_DUCKDB_MAX_ROWS", "200000000")),
        )
        tenant_plan = ctx.tenant_plan or router.plan_for_tenant(
            ctx.tenant_id, os.getenv("ETL_DEFAULT_TENANT_PLAN", "free"))
        complexity = "distributed" if any(
            t.name == "aggregate" and t.params.get("salt_column") for t in self.transformers
        ) else "normal"
        decision = router.choose(estimated_bytes, tenant_plan=tenant_plan,
                                 complexity=complexity,
                                 row_count=len(df), engine_override=engine_override)
        duckdb_supported = {"filter_rows", "aggregate", "rename_columns", "drop_duplicates",
                            "cast_types", "handle_nulls", "join"}
        if decision.engine in {"duckdb", "spark", "bigquery"} and not self.transformers:
            decision = EngineDecision("pandas", estimated_bytes, decision.reason + "; no transforms to run")
        elif decision.engine == "duckdb" and any(t.name not in duckdb_supported for t in self.transformers):
            if engine_override:
                raise ValueError("DuckDB does not support every transformer in this pipeline")
            decision = EngineDecision("pandas", estimated_bytes,
                                      decision.reason + "; fallback to Pandas for unsupported transformers")
        result.engine, result.engine_reason = decision.engine, decision.reason
        engine_event = {"event": "engine_selected", "engine": decision.engine,
                        "estimated_bytes": estimated_bytes, "rows": len(df), "reason": decision.reason}
        result.events.append(engine_event)
        log.info("Engine selected: %s (%s bytes): %s", decision.engine, estimated_bytes, decision.reason)
        if on_event:
            on_event(engine_event)

        specs = []
        for t in self.transformers:
            params = dict(t.params)
            if (decision.engine in {"duckdb", "spark", "bigquery"} and t.name == "join"
                    and getattr(t, "_right_extractor", None) is not None):
                params["_right_dataframe"] = t._right_extractor.extract(ctx)
            specs.append({"type": t.name, "params": params})
        if decision.engine == "duckdb" and self.transformers:
            from etl.engines.duckdb_engine import DuckDBEngine
            engine = DuckDBEngine()
            try:
                t0 = time.time()
                df = engine.transform(df, specs)
                emit("transform", "duckdb", len(df), t0)
            finally:
                engine.close()
        elif decision.engine == "spark" and self.transformers:
            from etl.engines.spark_engine import SparkEngine
            engine = SparkEngine()
            try:
                t0 = time.time()
                spark_df = engine.spark.createDataFrame(df)
                spark_df = engine.transform(spark_df, specs)
                df = spark_df.toPandas()
                emit("transform", "spark", len(df), t0)
            finally:
                engine.close()
        elif decision.engine == "bigquery" and self.transformers:
            from etl.engines.bigquery_engine import BigQueryEngine
            engine = BigQueryEngine(
                project=os.getenv("ETL_BIGQUERY_PROJECT"),
                dataset=os.getenv("ETL_BIGQUERY_DATASET"),
                location=os.getenv("ETL_BIGQUERY_LOCATION"),
            )
            try:
                t0 = time.time()
                df = engine.transform(df, specs)
                emit("transform", "bigquery", len(df), t0)
            finally:
                engine.close()
        else:
            for t in self.transformers:
                t0 = time.time()
                df = t.transform(df, ctx)
                emit("transform", t, len(df), t0)
        t0 = time.time()
        result.path = self.loader.load(df, ctx)
        result.rows_out = len(df)
        stats = getattr(self.loader, "last_write_stats", {})
        result.bytes_out = int(stats.get("bytes", 0))
        emit("load", self.loader, len(df), t0, bytes=result.bytes_out,
             objects=stats.get("objects", 1))
        log.info("[%s] load -> %s", ctx.tenant_id, result.path)
        return result
