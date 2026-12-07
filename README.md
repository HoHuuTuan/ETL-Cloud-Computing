# ETL SaaS – Bộ module Extract / Transform / Load dạng cắm được

```
etl/
├── cli.py             # python -m etl.cli run|run-all|list
├── devtools/seed.py   # nạp dữ liệu mẫu
├── core/
│   ├── config.py      # đọc YAML, ${ENV}, {{tenant_id}}
│   ├── base.py        # Step, Extractor, Transformer, Loader, RunContext (giao diện chung)
│   ├── registry.py    # @register + tự phát hiện plugin
│   ├── pipeline.py    # Pipeline.from_config(...).run(ctx)
│   └── storage.py     # tạo MinIO client (tham số hoặc env MINIO_*)
├── extractors/        # csv · json · sql (PostgreSQL/MySQL từ xa) · minio · api (REST, phân trang, retry)
├── transformers/      # cast_types · normalize_values · handle_nulls · drop_duplicates · rename_columns
│                      # filter_rows · join · aggregate
├── jobs/              # Giai đoạn 2: queue (Redis) · store (jobs, job_logs) · worker · service (submit_job)
└── scheduler/         # Airflow DAG / Prefect flow đọc schedules.yaml, chỉ đẩy job vào hàng đợi
├── engines/           # Giai đoạn 3: router + DuckDB/Spark/BigQuery adapters + skew helper
├── benchmarks/        # So sánh hiệu năng engine trên cùng workload
└── loaders/           # parquet_minio  ->  <tenant_id>/<YYYY>/<MM>/<DD>/<dataset>.parquet
pipelines/  tenants.yaml     # cấu hình pipeline (YAML) và danh sách tenant
schema/pipeline.schema.json   # HỢP ĐỒNG cấu hình pipeline (JSON Schema) – giao cho Người 3
docs/PIPELINE_CONTRACT.md    # tham số từng module (sinh tự động)
docs/example_pipeline.json   # ví dụ cấu hình dạng JSON
schedules.yaml               # lịch chạy (cron) cho Airflow/Prefect
docker-compose.yml           # PostgreSQL + MySQL + Redis + MinIO cho dev
HUONG_DAN.md                 # <-- làm từng bước ở đây
tests/                 # unit test (không cần server) + 4 integration test (pytest -m integration)
```

## Giao diện chung
| Loại        | Khởi tạo        | Phương thức                         | Trả về    |
|-------------|-----------------|-------------------------------------|-----------|
| Extractor   | `**params`      | `extract(ctx)`                      | DataFrame |
| Transformer | `**params`      | `transform(df, ctx)`                | DataFrame |
| Loader      | `**params`      | `load(df, ctx)`                     | đường dẫn |

`ctx = RunContext(tenant_id, run_date, run_id)` – `tenant_id` được kiểm tra regex để chống path traversal.

## Thêm module mới (cắm vào, không sửa lõi)
```python
# etl/extractors/api_extractor.py
from etl.core.base import Extractor
from etl.core.registry import register

@register("api")
class ApiExtractor(Extractor):
    def validate(self): self._require("url")
    def extract(self, ctx): ...   # trả về DataFrame
```

## Ví dụ cấu hình pipeline
```python
cfg = {
  "extract":   {"type": "sql", "params": {"url": "postgresql+psycopg2://u:p@host/db",
                "query": "SELECT * FROM orders WHERE tenant_id = :tenant_id"}},
  "transform": [{"type": "drop_duplicates"},
                {"type": "cast_types", "params": {"columns": {"amount": "float"}}}],
  "load":      {"type": "parquet_minio", "params": {"bucket": "curated", "dataset": "orders"}},
}
Pipeline.from_config(cfg).run(RunContext(tenant_id="acme"))
```

## Chạy test
```
pip install -r requirements.txt
pytest -q
```
Test không cần server: MinIO dùng `FakeMinio` (conftest.py), SQL dùng SQLite qua cùng SQLAlchemy URL.

## Hợp đồng cấu hình pipeline
Nguồn sự thật: `etl/core/contract.py`. Sửa/thêm module xong chạy `python -m etl.devtools.gen_contract`
để sinh lại schema + tài liệu (test sẽ báo lỗi nếu quên). Kiểm tra một file cấu hình: `python -m etl.cli validate pipelines/x.yaml`.

## Thứ tự làm sạch (frontend)
`Nhận diện kiểu dữ liệu` luôn là bước 1 (kể cả khi dữ liệu còn khoảng trắng, `N/A`, số `1.234,5`, ngày `29/11/2026`),
rồi mới tới chuẩn hoá giá trị → tên cột → loại trùng → bỏ dòng không dùng được → xử lý giá trị thiếu.
Cấu hình `job.json` gửi backend có `transform.steps` bắt đầu bằng `cast_types`; `transform.prepare` hiện luôn `null`.

## Giai đoạn 2 – hàng đợi + worker (Người 1)
Chi tiết, sơ đồ và cách vận hành: `docs/PHASE2_WORKER.md`.
```bash
docker compose up -d postgres redis minio && cp .env.example .env && set -a && source .env && set +a
python -m etl.cli init-db
python -m etl.cli submit pipelines/csv_to_parquet.yaml --tenant acme      # in ra job_id
python -m etl.cli worker                                                   # Ctrl+C để dừng; --once chạy một job
python -m etl.cli job <job_id>                                             # trạng thái + log
```


## Giai đoạn 3–4 – Người 1
Chi tiết phần triển khai nối trên code hiện tại, cách cấu hình engine, partition Parquet, benchmark và giới hạn native Big Data: `docs/PHASE3_4_NGUOI_1.md`.

Pipeline ước lượng `DataFrame.memory_usage(deep=True)` sau Extract. Ngưỡng mặc định: Pandas <= 1GB, DuckDB <= 10GB, Spark trên ngưỡng đó. Có thể cấu hình `ETL_PANDAS_MAX_BYTES`, `ETL_DUCKDB_MAX_BYTES`, `ETL_LARGE_ENGINE`, `ETL_DEFAULT_TENANT_PLAN`. Vì Extractor/Loader hiện dùng Pandas DataFrame, chưa bật Spark cho dữ liệu TB cho đến khi native object-storage I/O hoàn tất.
