"""Optional PySpark adapter. Spark is imported lazily for local development."""
from __future__ import annotations

import os
import sys

from etl.engines.base import EngineAdapter


class SparkEngine(EngineAdapter):
    name = "spark"

    def __init__(self, spark=None, master=None, app_name="ETL-SaaS"):
        try:
            from pyspark.sql import SparkSession
        except ImportError as exc:
            raise RuntimeError("Install pyspark to use Spark: pip install pyspark") from exc
        self._owns_session = spark is None
        python_executable = os.environ.get("PYSPARK_PYTHON") or sys.executable
        os.environ["PYSPARK_PYTHON"] = python_executable
        os.environ.setdefault("PYSPARK_DRIVER_PYTHON", python_executable)
        builder = SparkSession.builder.appName(app_name)
        builder = builder.config("spark.pyspark.python", python_executable)
        builder = builder.config("spark.pyspark.driver.python", python_executable)
        if master:
            builder = builder.master(master)
        self.spark = spark or builder.getOrCreate()

    def read_parquet(self, path):
        return self.spark.read.parquet(path)

    def transform(self, df, steps):
        from pyspark.sql import functions as F

        for step in steps:
            kind, p = step["type"], step.get("params", {})
            if kind == "filter_rows":
                for cond in p["conditions"]:
                    col, op, val = F.col(cond["column"]), cond["op"], cond.get("value")
                    if op == "eq": expr = col == val
                    elif op == "ne": expr = col != val
                    elif op == "gt": expr = col > val
                    elif op in {"gte", "ge"}: expr = col >= val
                    elif op == "lt": expr = col < val
                    elif op in {"lte", "le"}: expr = col <= val
                    elif op == "contains": expr = col.contains(str(val))
                    elif op == "is_null": expr = col.isNull()
                    elif op == "not_null": expr = col.isNotNull()
                    elif op == "in": expr = col.isin(val or [])
                    elif op == "not_in": expr = ~col.isin(val or [])
                    else: raise ValueError(f"Unsupported Spark filter operation: {op}")
                    df = df.filter(expr)
            elif kind == "cast_types":
                types = {"int":"long", "integer":"long", "float":"double", "double":"double",
                         "str":"string", "string":"string", "bool":"boolean", "boolean":"boolean",
                         "datetime":"timestamp", "timestamp":"timestamp", "date":"date"}
                for name, typ in p["columns"].items():
                    if typ not in types: raise ValueError(f"Unsupported Spark cast type: {typ}")
                    col = F.col(name).cast(types[typ])
                    if p.get("errors") == "raise" and df.filter(F.col(name).isNotNull() & col.isNull()).limit(1).count():
                        raise ValueError(f"Cannot cast column {name} to {typ}")
                    df = df.withColumn(name, col)
            elif kind == "handle_nulls":
                for name, value in p.get("fill", {}).items():
                    df = df.withColumn(name, F.coalesce(F.col(name), F.lit(value)))
                for name, method in p.get("fill_stat", {}).items():
                    agg = {"mean":F.mean, "median":F.median, "min":F.min, "max":F.max,
                           "mode":lambda c: F.mode(c)}.get(method)
                    if agg is None: raise ValueError(f"Unsupported null fill statistic: {method}")
                    value = df.select(agg(F.col(name)).alias("v")).first()["v"]
                    df = df.withColumn(name, F.coalesce(F.col(name), F.lit(value)))
                if p.get("drop_subset"):
                    subset = p["drop_subset"]
                    condition = None
                    for name in subset:
                        part = F.col(name).isNull()
                        condition = part if condition is None else (condition | part if p.get("drop_how", "any") == "any" else condition & part)
                    df = df.filter(~condition)
            elif kind == "drop_duplicates":
                df = df.dropDuplicates(p.get("subset") or None)
            elif kind == "join":
                right_pdf = p.get("_right_dataframe")
                if right_pdf is None: raise ValueError("Spark join requires a materialized right input")
                right = self.spark.createDataFrame(right_pdf)
                if p.get("on"):
                    df = df.join(right, on=p["on"], how=p.get("how", "left"))
                else:
                    left_keys = p["left_on"] if isinstance(p["left_on"], list) else [p["left_on"]]
                    right_keys = p["right_on"] if isinstance(p["right_on"], list) else [p["right_on"]]
                    if len(left_keys) != len(right_keys):
                        raise ValueError("left_on and right_on must have the same number of columns")
                    condition = None
                    for left_key, right_key in zip(left_keys, right_keys):
                        part = df[left_key] == right[right_key]
                        condition = part if condition is None else condition & part
                    df = df.join(right, condition, p.get("how", "left"))
            elif kind == "aggregate":
                groups = p["group_by"]
                aggs = []
                for out, (column, func) in p["aggs"].items():
                    fn = {"sum":F.sum, "mean":F.avg, "avg":F.avg, "min":F.min,
                          "max":F.max, "count":F.count}.get(func)
                    if fn is None: raise ValueError(f"Unsupported Spark aggregate: {func}")
                    aggs.append(fn(F.col(column)).alias(out))
                salt_column = p.get("salt_column")
                buckets = p.get("buckets", 0)
                if salt_column:
                    if not isinstance(buckets, int) or buckets < 2:
                        raise ValueError("buckets must be at least 2 when salt_column is set")
                    salt = F.pmod(F.hash(F.col(salt_column)), F.lit(buckets)).alias("__etl_salt")
                    partial_aggs = []
                    specs = {}
                    for i, (out, (column, func)) in enumerate(p["aggs"].items()):
                        if func in {"mean", "avg"}:
                            partial_aggs.extend([F.sum(column).alias(f"__sum_{i}"), F.count(column).alias(f"__count_{i}")])
                            specs[out] = ("mean", i)
                        else:
                            fn = {"sum":F.sum, "min":F.min, "max":F.max, "count":F.count}.get(func)
                            if fn is None: raise ValueError(f"Unsupported salted aggregate: {func}")
                            partial_aggs.append(fn(column).alias(f"__value_{i}"))
                            specs[out] = (func, i)
                    partial = df.groupBy(*groups, salt).agg(*partial_aggs)
                    final_aggs = []
                    for out, (func, i) in specs.items():
                        if func == "mean":
                            final_aggs.append((F.sum(f"__sum_{i}") / F.sum(f"__count_{i}")).alias(out))
                        else:
                            fn = {"sum":F.sum, "min":F.min, "max":F.max, "count":F.sum}[func]
                            final_aggs.append(fn(f"__value_{i}").alias(out))
                    df = partial.groupBy(*groups).agg(*final_aggs)
                    continue
                df = df.groupBy(*groups).agg(*aggs)
            elif kind == "rename_columns":
                for old, new in p["mapping"].items():
                    df = df.withColumnRenamed(old, new)
            else:
                raise NotImplementedError(f"Unsupported Spark transformer: {kind}")
        return df

    def write_parquet(self, df, path, partition_by=None, mode="overwrite", max_records_per_file=None):
        writer = df.write.mode(mode)
        if partition_by:
            writer = writer.partitionBy(*partition_by)
        if max_records_per_file:
            writer = writer.option("maxRecordsPerFile", int(max_records_per_file))
        writer.parquet(path)

    def close(self):
        if self._owns_session:
            self.spark.stop()
