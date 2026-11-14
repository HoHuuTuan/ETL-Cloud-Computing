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
├── extractors/        # csv · json · sql (PostgreSQL/MySQL) · minio
├── transformers/      # cast_types · handle_nulls · drop_duplicates · rename_columns
│                      # filter_rows · join · aggregate
└── loaders/           # parquet_minio  ->  <tenant_id>/<YYYY>/<MM>/<DD>/<dataset>.parquet
pipelines/  tenants.yaml     # cấu hình pipeline (YAML) và danh sách tenant
schema/pipeline.schema.json   # HỢP ĐỒNG cấu hình pipeline (JSON Schema) – giao cho Người 3
docs/PIPELINE_CONTRACT.md    # tham số từng module (sinh tự động)
docs/example_pipeline.json   # ví dụ cấu hình dạng JSON
docker-compose.yml           # PostgreSQL + MySQL + MinIO cho dev
HUONG_DAN.md                 # <-- làm từng bước ở đây
tests/                 # 50 unit test + 4 integration test (pytest -m integration)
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
