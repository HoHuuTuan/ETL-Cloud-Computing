# Hướng dẫn làm từng bước (1 người)

Mỗi bước có **mục tiêu → lệnh → cách kiểm tra đã xong**. Xong bước nào mới sang bước tiếp.

---
## Bước 1 – Chạy bộ khung và hiểu nó (≈ 30–60 phút)

```bash
unzip etl_platform.zip -d etl_platform && cd etl_platform
python -m venv .venv
source .venv/bin/activate            # Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
pytest -q                            # kỳ vọng: 50 passed, 4 deselected
python -m etl.cli list               # liệt kê các module đã đăng ký
```
**Đọc theo thứ tự**: `etl/core/base.py` → `registry.py` → một extractor (`csv_extractor.py`) →
một transformer (`filter_rows.py`) → `parquet_minio.py` → `pipeline.py`.

**Xong khi**: pytest xanh và bạn giải thích được vì sao thêm module chỉ cần thả 1 file + `@register`.

---
## Bước 2 – Dựng PostgreSQL / MySQL / MinIO thật và chạy test tích hợp

```bash
cp .env.example .env
# Nếu lỗi 'pull access denied for minio/minio': MinIO đã gỡ image, compose đã đổi sang pgsty/silo (xem docker-compose.yml)
docker compose up -d                 # postgres:5433, mysql:3306, redis:6379, minio:9000 (web: http://localhost:9001, minioadmin/minioadmin)
docker compose ps                    # chờ cột STATUS = healthy
set -a; source .env; set +a          # nạp biến môi trường (PowerShell: đặt từng biến bằng $env:TEN="gia_tri")
python -m etl.devtools.seed          # tạo bảng orders (2 tenant) + bucket raw/curated + customers/*.csv
pytest -m integration -q             # kỳ vọng: 4 passed
```
- Thử MySQL: đổi `SOURCE_DB_URL` sang dòng `mysql+pymysql://...` trong `.env`, nạp lại env, seed lại, chạy lại pytest.
- Mở http://localhost:9001 để nhìn tận mắt file Parquet trong bucket `curated`.

**Xong khi**: 4 test tích hợp pass và thấy `acme/2026/…/revenue_by_customer.parquet` trong MinIO.

---
## Bước 3 – Pipeline hoàn chỉnh đầu tiên (đã có sẵn, bạn chạy và sửa thử)

`pipelines/orders_revenue.yaml` làm: đọc orders từ DB (lọc theo tenant) → loại trùng → ép kiểu → bỏ dòng thiếu
amount → giữ đơn `paid` → join danh sách khách từ MinIO → tính doanh thu theo khách → đổi tên cột → ghi Parquet.

```bash
python -m etl.cli run pipelines/orders_revenue.yaml --tenant acme --date 2026-11-07
# in ra: s3://curated/acme/2026/11/07/revenue_by_customer.parquet
python -m etl.cli run pipelines/orders_revenue.yaml --tenant globex
```
Kết quả đúng cho acme: An = 150.5, Binh = 275.0 (đơn 2 trùng chỉ tính 1 lần; đơn 3 bị huỷ + null nên loại).

Cú pháp cấu hình:
- `${SOURCE_DB_URL}` lấy từ biến môi trường (không ghi mật khẩu vào file).
- `{{tenant_id}}`, `{{run_date}}` thay theo lần chạy.
- Câu SQL luôn dùng `:tenant_id` (bind param) để cách ly dữ liệu giữa các tenant.
- Lưu ý YAML: đừng đặt `{{...}}` trong dấu `{}` một dòng; dùng dạng nhiều dòng như file mẫu.

**Bài tập**: (1) thêm `filter_rows` chỉ lấy đơn từ ngày 2026-11-02; (2) đổi `aggregate` sang `mean`; (3) viết pipeline
mới cho nguồn MinIO → Parquet. Sau mỗi lần sửa chạy lại và xem file kết quả.

**Chạy lại cùng ngày** sẽ ghi đè cùng một file (idempotent). Muốn giữ từng lần chạy riêng, thêm `--run-id r1` → tên file `…-r1.parquet`.

---
## Bước 4 – Nhiều tenant, lập lịch, mở rộng

**4.1 Nhiều tenant**: sửa `tenants.yaml` (mỗi tenant một danh sách pipeline), rồi
```bash
python -m etl.cli run-all tenants.yaml
```
Một tenant lỗi không làm dừng tenant khác; lệnh trả exit code 1 nếu có lỗi (để cron/CI phát hiện).

**4.2 Lập lịch bằng cron** (chạy 02:00 mỗi ngày; `crontab -e`):
```
0 2 * * * cd /duong/dan/etl_platform && . .venv/bin/activate && set -a && . ./.env && set +a && python -m etl.cli run-all tenants.yaml >> logs/etl.log 2>&1
```
Khi cần phụ thuộc giữa các job, retry, giao diện theo dõi → chuyển sang Airflow/Prefect; module hiện tại gọi lại được nguyên vẹn.

**4.3 Việc nên làm tiếp (theo mức ưu tiên)**
1. Retry + timeout cho extractor/loader (kết nối mạng hay lỗi tạm thời).
2. Ghi log/metadata mỗi lần chạy (tenant, pipeline, số dòng vào/ra, thời gian, trạng thái) vào một bảng `runs`.
3. Kiểm tra chất lượng dữ liệu (số dòng > 0, không null cột khoá) như một transformer `validate`.
4. API (FastAPI) để tạo/chạy pipeline; lưu cấu hình theo tenant trong DB thay vì file YAML.
5. Dữ liệu lớn: đọc theo chunk hoặc đổi sang Polars/Spark (giữ nguyên giao diện Extractor/Transformer/Loader).
6. Triển khai: Dockerfile cho ứng dụng + chạy trên VPS/Kubernetes, MinIO thay bằng S3 thật nếu lên cloud.

---
## Ghi chú về những gì đã kiểm tra
Đã chạy thật trên PostgreSQL (bản nhúng) và một S3-server giả lập (moto) nói chuyện bằng đúng MinIO client:
seed, 4 test tích hợp, `run` và `run-all` đều thành công. **Chưa chạy** với image MinIO/MySQL thật của docker-compose
trong môi trường của mình, nên ở Bước 2 nếu có lỗi, hãy báo lại kèm thông báo lỗi.

---

## Giai đoạn 3–4 (Người 1) – tiếp tục trên project hiện tại

Đọc `docs/PHASE3_4_NGUOI_1.md` để biết các thay đổi đã nối trực tiếp vào pipeline/loader/contract hiện hữu và giới hạn còn lại.

Cập nhật JSON Schema + tài liệu contract sau khi thay đổi cấu hình:

```powershell
python -m etl.devtools.gen_contract
```

Chạy benchmark Pandas/DuckDB (và Spark nếu đã cài PySpark):

```powershell
python -m etl.benchmarks.compare_engines --rows 100000 --output benchmark.json
```

Biến môi trường định tuyến engine: `ETL_PANDAS_MAX_BYTES`, `ETL_DUCKDB_MAX_BYTES`, `ETL_LARGE_ENGINE`, `ETL_DEFAULT_TENANT_PLAN`. Không đặt ngưỡng Spark thấp trong demo hiện tại vì Extractor/Loader của pipeline vẫn dùng Pandas DataFrame; cần native object-storage I/O trước khi chạy dữ liệu Big Data thực tế.
