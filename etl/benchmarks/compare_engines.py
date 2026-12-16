"""Benchmark DuckDB vs pandas trên cùng workload tổng hợp.

Ví dụ: python -m etl.benchmarks.compare_engines --rows 1000000 --output benchmark.json
Chỉ so sánh trên cùng máy/dataset; không dùng số liệu benchmark giả định trong báo cáo.
"""
from __future__ import annotations
import argparse, json, os, platform, sys, time
from pathlib import Path
import pandas as pd

def run(rows: int) -> dict:
    df = pd.DataFrame({
        "tenant_id": [f"tenant-{i % 20}" for i in range(rows)],
        "product_id": [i % 5000 for i in range(rows)],
        "quantity": [i % 7 + 1 for i in range(rows)],
        "revenue": [(i % 7 + 1) * 12.5 for i in range(rows)],
    })
    result = {"rows": rows, "platform": platform.platform(), "python": platform.python_version(), "engines": {}}
    t0 = time.perf_counter()
    expected = (df.groupby("tenant_id", as_index=False)
                  .agg(total_quantity=("quantity", "sum"), total_revenue=("revenue", "sum"))
                  .sort_values("tenant_id").reset_index(drop=True))
    result["engines"]["pandas"] = {"seconds": round(time.perf_counter()-t0, 4), "output_rows": len(expected)}
    try:
        import duckdb
        con = duckdb.connect()
        con.register("source_df", df)
        t0 = time.perf_counter()
        actual = con.execute("""SELECT tenant_id, SUM(quantity) total_quantity,
            SUM(revenue) total_revenue FROM source_df GROUP BY tenant_id ORDER BY tenant_id""").df()
        elapsed = time.perf_counter()-t0
        pd.testing.assert_frame_equal(expected, actual, check_dtype=False, check_exact=False, rtol=1e-9)
        result["engines"]["duckdb"] = {"seconds": round(elapsed, 4), "output_rows": len(actual),
                                        "matches_pandas": True}
        con.close()
    except ImportError:
        result["engines"]["duckdb"] = {"available": False}
    try:
        # Windows commonly resolves "python" to the Microsoft Store alias in Spark workers.
        os.environ["PYSPARK_PYTHON"] = sys.executable
        os.environ.setdefault("PYSPARK_DRIVER_PYTHON", sys.executable)
        from pyspark.sql import SparkSession, functions as F
        spark = (SparkSession.builder.master("local[2]").appName("etl-engine-benchmark")
                 .config("spark.pyspark.python", sys.executable)
                 .config("spark.pyspark.driver.python", sys.executable).getOrCreate())
        try:
            sdf = spark.createDataFrame(df)
            t0 = time.perf_counter()
            actual = (sdf.groupBy("tenant_id")
                      .agg(F.sum("quantity").alias("total_quantity"),
                           F.sum("revenue").alias("total_revenue"))
                      .orderBy("tenant_id").toPandas())
            elapsed = time.perf_counter()-t0
            pd.testing.assert_frame_equal(expected, actual, check_dtype=False, check_exact=False, rtol=1e-9)
            result["engines"]["spark"] = {"seconds": round(elapsed, 4), "output_rows": len(actual),
                                           "matches_pandas": True, "master": "local[2]"}
        finally:
            spark.stop()
    except ImportError:
        result["engines"]["spark"] = {"available": False, "note": "Cài pyspark để benchmark"}
    return result

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--rows", type=int, default=100000)
    ap.add_argument("--output", default="benchmark.json")
    args=ap.parse_args()
    if args.rows <= 0: ap.error("--rows phải > 0")
    result=run(args.rows)
    Path(args.output).write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(result, indent=2, ensure_ascii=False))
if __name__ == "__main__": main()
