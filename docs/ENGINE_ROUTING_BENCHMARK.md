# ETL engine routing and benchmark notes

## Routing algorithm

`Pipeline.run_detailed` measures the extracted Pandas frame with `memory_usage(deep=True)` and counts its rows. `EngineRouter` chooses an engine in this order:

1. An explicit `engine_override`, after checking that the tenant plan allows it.
2. Pandas when bytes and rows fit the Pandas thresholds and the transform is not marked distributed.
3. DuckDB when bytes and rows fit the DuckDB thresholds and the transform is not marked distributed.
4. The configured large engine (`spark` or `bigquery`) for larger or distributed work; a plan without that entitlement is rejected.

Tenant plans come from trusted deployment configuration: `ETL_TENANT_PLANS` maps tenant IDs to `free`, `pro`, or `enterprise`; `ETL_DEFAULT_TENANT_PLAN` supplies the fallback. Keep this mapping outside user supplied pipeline/job configuration. Defaults and initial thresholds are in `.env.example`.

The worker records an `engine_selected` event with engine, reason, row count, and estimated input bytes. Extract, transform, and load events include elapsed seconds and row counts; load also records output bytes and object count. These events are available to the worker's structured logs and job log store.

## Local benchmark

Measured on Windows 11, Python 3.12.3, local Spark `local[2]`, one 100,000 row synthetic dataset, on 2026-12-16. The benchmark applies the same grouped sum to Pandas, DuckDB, and Spark and checks every result against Pandas.

| Engine | Transform seconds | Output rows | Matches Pandas |
|---|---:|---:|---|
| Pandas | 0.0124 | 20 | Reference |
| DuckDB | 0.0135 | 20 | Yes |
| Spark | 8.4091 | 20 | Yes |

Raw run metadata is in [`benchmark_phase3.json`](../benchmark_phase3.json). Reproduce it with:

```powershell
python -m etl.benchmarks.compare_engines --rows 100000 --output benchmark_phase3.json
```

This single local run is a correctness check and a small-workload comparison, not a production threshold study. The timed interval excludes Spark session startup and input frame creation but includes the Spark action and conversion of the small result back to Pandas. It does not measure cloud cost, object storage I/O, worker memory, or distributed cluster performance. Run multiple sizes and repetitions on the target hardware before setting production thresholds.

## Partitioned Parquet

The MinIO loader preserves the existing tenant/date path when partitioning is disabled. With `partition_by`, it writes Hive-style `column=value` folders and returns the dataset root URI. `max_rows_per_file` caps rows per Parquet object; `last_write_stats` reports bytes and object count. Use low-cardinality partition columns such as date or region to avoid creating excessive small objects.

## Limits for the demo

Extractors currently return Pandas DataFrames and the loader accepts Pandas DataFrames. DuckDB, Spark, and BigQuery transformations therefore materialize the extracted data in the worker first. Spark has Parquet read/write helpers, but the pipeline does not yet use Spark-native extraction/loading. BigQuery stages a Pandas frame to temporary tables. These adapters demonstrate the shared transform contract and result equivalence; they are not end-to-end processing paths for multi-gigabyte or terabyte inputs.

Spark cluster deployment, BigQuery credentials/datasets, and Airflow/Prefect services require separate environment setup. The local Spark test and benchmark do not verify cloud deployment.
