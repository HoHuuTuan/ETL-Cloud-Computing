# Giai đoạn 3–4 – ETL engine và hoàn thiện (Người 1)

Tài liệu này ghi trạng thái triển khai cho phần Người 1 trong kế hoạch dự án.

## Bộ điều phối engine

`EngineRouter` chọn engine theo số byte ước tính, số dòng, độ phức tạp transform và gói tenant. Ngưỡng cấu hình qua môi trường:

```dotenv
ETL_PANDAS_MAX_BYTES=1000000000
ETL_DUCKDB_MAX_BYTES=10000000000
ETL_PANDAS_MAX_ROWS=20000000
ETL_DUCKDB_MAX_ROWS=200000000
ETL_LARGE_ENGINE=spark
ETL_DEFAULT_TENANT_PLAN=free
ETL_TENANT_PLANS={}
ETL_BIGQUERY_PROJECT=
ETL_BIGQUERY_DATASET=
ETL_BIGQUERY_LOCATION=
```

Mặc định: free dùng Pandas/DuckDB, pro thêm Spark, enterprise thêm BigQuery. Gói tenant được ánh xạ bằng `ETL_TENANT_PLANS` trong cấu hình triển khai tin cậy (ví dụ `{"acme":"pro"}`); `ETL_DEFAULT_TENANT_PLAN` là gói dự phòng. Không nhận gói từ cấu hình do client gửi. Ngưỡng hàng và byte là giá trị khởi điểm; hãy hiệu chỉnh bằng benchmark trên phần cứng triển khai.

Có thể chỉ định engine trong code với `Pipeline.run_detailed(..., engine_override="duckdb")` để benchmark cùng một pipeline trên các engine. Quyền gói tenant vẫn được kiểm tra.

## Các engine

- Pandas chạy pipeline mặc định và các transformer chưa được adapter hỗ trợ.
- DuckDB chạy lọc, loại trùng, cast, xử lý null, join, aggregate và đổi tên cột.
- Spark chạy các bước trên DataFrame Spark, gồm lọc, join, aggregate, cast, xử lý null, loại trùng và đổi tên. Khi pipeline tự tạo Spark session, session được dừng sau job.
- BigQuery có adapter SQL tùy chọn; cần cài `google-cloud-bigquery`, cấu hình ADC và đặt các biến `ETL_BIGQUERY_*`.

Khi aggregate có `salt_column` và `buckets`, Spark chia partial aggregate theo hash của cột cardinality cao rồi aggregate lần hai theo key gốc. Không dùng hot key làm cột salt. Helper `aggregate_with_hash_salt` có kiểm thử đối chiếu với kết quả không salt.

## Partition và metadata

Loader Parquet/MinIO hỗ trợ `partition_by` kiểu Hive và `max_rows_per_file`. Nếu không bật hai tùy chọn này, URI cũ `<tenant>/<YYYY>/<MM>/<DD>/<dataset>.parquet` không đổi. Sự kiện worker ghi engine đã chọn, byte và số dòng đầu vào, thời gian transform/load, số dòng đầu ra và byte/object đã ghi.

## Giới hạn cần nêu khi demo

Pipeline Extractor hiện trả Pandas DataFrame và loader nhận Pandas DataFrame. Vì vậy demo DuckDB/Spark chạy cùng pipeline và cho kết quả tương đương, nhưng vẫn chuyển dữ liệu qua bộ nhớ worker trước khi transform; đường xử lý này chưa phải Big Data end-to-end cho hàng chục GB/TB. Adapter Spark có API đọc/ghi Parquet độc lập, nhưng cần Spark-native Extractor/Loader cùng cấu hình S3A/GCS để xử lý dữ liệu lớn mà không materialize toàn bộ vào Pandas. BigQuery cũng cần source/sink native để tránh staging toàn bộ DataFrame.

Airflow/Prefect và Spark cluster trên cloud cần được triển khai, cấu hình và kiểm thử riêng; kiểm thử local Spark không xác nhận chúng hoạt động trên cloud.

## Chạy và kiểm tra

```powershell
pip install -r requirements.txt
pip install pyspark                 # tùy chọn; cần Java để chạy Spark local
python -m etl.devtools.gen_contract
python -m pytest -q
python -m pytest -m integration -q  # cần PostgreSQL + MinIO từ docker compose
python -m etl.benchmarks.compare_engines --rows 100000 --output benchmark.json
```

Benchmark kiểm tra kết quả Pandas/DuckDB/Spark có khớp nhau trên cùng workload và ghi lại thời gian đo được. Không dùng số liệu local làm ngưỡng production nếu chưa benchmark trên phần cứng mục tiêu.
