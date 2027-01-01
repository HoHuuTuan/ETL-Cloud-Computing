# Hợp đồng cấu hình pipeline (v1)

> Sinh tự động từ `etl/core/contract.py` – **đừng sửa tay**. File máy đọc: `schema/pipeline.schema.json` (JSON Schema draft 2020-12).

## Hình dạng tổng quát

```json
{ "version": 1, "name": "ten_pipeline",
  "extract":   { "type": "...", "params": { } },
  "transform": [ { "type": "...", "params": { } } ],
  "load":      { "type": "...", "params": { } } }
```

- `transform` chạy **tuần tự** từ trên xuống. Có thể rỗng.
- Mỗi bước là `{type, params}`. `params` có thể bỏ nếu module không có tham số bắt buộc.
- Tham số lạ bị **từ chối** (additionalProperties = false).
- Chuỗi có thể chứa `${BIEN_MOI_TRUONG}` (bí mật, do server nạp) và `{{tenant_id}}`, `{{run_date}}` (server thay theo lần chạy). Chỉ dùng placeholder ở trường kiểu chuỗi.
- Frontend **không** gửi `client`/`engine` (đối tượng Python, chỉ dùng khi test).

## Extract (`extract.type`)

### `csv` – Đọc file CSV

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `path` | chuỗi | có |  | Đường dẫn file CSV. |
| `sep` | chuỗi |  | `','` | Ký tự phân tách cột. |
| `encoding` | chuỗi |  | `'utf-8'` |  |
| `dtype` | object |  |  | Ép kiểu lúc đọc: {cột: kiểu pandas}. |
| `usecols` | danh sách chuỗi |  |  | Chỉ đọc các cột này. |

### `excel` – Đọc file Excel (.xlsx, .xlsm)

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `path` | chuỗi | có |  | Đường dẫn file Excel. |
| `sheet` | chuỗi |  |  | Tên trang tính. Bỏ trống = trang đầu tiên. |

### `json` – Đọc file JSON / JSON Lines

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `path` | chuỗi | có |  | Đường dẫn file JSON. |
| `lines` | true/false |  | `false` | true nếu là JSON Lines (mỗi dòng một object). |
| `record_path` | chuỗi hoặc danh sách chuỗi |  |  | Khoá (hoặc đường khoá lồng nhau) chứa danh sách bản ghi. |
| `encoding` | chuỗi |  | `'utf-8'` |  |

### `sql` – Đọc từ PostgreSQL / MySQL (SQLAlchemy URL)

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `url` | chuỗi | có |  | vd postgresql+psycopg2://user:pass@host/db hoặc mysql+pymysql://... Dùng ${BIEN_MOI_TRUONG} cho mật khẩu. |
| `query` | chuỗi | có |  | Chỉ câu SELECT/WITH. Dùng bind param :ten; luôn có sẵn :tenant_id. |
| `params` | object |  |  | Giá trị cho các bind param bổ sung. |
| `connect_timeout` | integer |  | `10` | Số giây chờ kết nối tới DB từ xa. |

### `api` – Đọc từ REST API (JSON)

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `url` | chuỗi | có |  | Địa chỉ API (http/https). Địa chỉ nội bộ bị chặn để tránh SSRF. |
| `method` | `GET` \| `POST` |  | `'GET'` |  |
| `headers` | object |  |  | Header, vd {"Authorization": "Bearer ${API_TOKEN}"}. Token lấy từ biến môi trường. |
| `params` | object |  |  | Query string. |
| `body` | any |  |  | Thân JSON (khi method=POST). |
| `record_path` | chuỗi |  |  | Khoá (dạng a.b.c) chứa danh sách bản ghi trong phản hồi. |
| `pagination` | object |  |  |  |
| `max_pages` | integer |  | `100` | Giới hạn số trang để chống vòng lặp vô hạn. |
| `timeout` | number |  | `30` |  |
| `max_retries` | integer |  | `3` | Thử lại khi 429/5xx/lỗi mạng. |
| `backoff` | number |  | `1.0` | Giây chờ ban đầu, nhân đôi mỗi lần. |

### `s3_csv` – Read CSV from Amazon S3

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `bucket` | chuỗi | có |  |  |
| `key` | chuỗi | có |  |  |
| `region` | chuỗi |  | `'us-east-1'` |  |
| `sep` | chuỗi |  | `','` |  |
| `encoding` | chuỗi |  | `'utf-8'` |  |

### `minio` – Đọc 1 object từ MinIO/S3

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `bucket` | chuỗi | có |  |  |
| `object_name` | chuỗi | có |  | Khoá object. Có thể dùng {{tenant_id}}. |
| `format` | `csv` \| `json` \| `jsonl` \| `parquet` |  |  | Bỏ trống = đoán theo đuôi file. |
| `record_path` | chuỗi hoặc danh sách chuỗi |  |  | Chỉ dùng khi format=json. |
| `endpoint` | chuỗi |  |  | host:port của MinIO/S3. Bỏ trống = lấy từ biến môi trường MINIO_ENDPOINT. |
| `access_key` | chuỗi |  |  | Khuyến nghị dùng ${MINIO_ACCESS_KEY}, không ghi thẳng khoá vào cấu hình. |
| `secret_key` | chuỗi |  |  | Khuyến nghị dùng ${MINIO_SECRET_KEY}. |
| `secure` | true/false |  |  | true = HTTPS. |

## Transform (`transform[].type`)

### `cast_types` – Ép kiểu cột

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `columns` | object | có |  | {tên_cột: kiểu}. |
| `errors` | `raise` \| `coerce` |  | `'raise'` | raise = lỗi nếu không ép được; coerce = chuyển thành null. |
| `na_values` | danh sách chuỗi |  |  | Ký hiệu thiếu ('N/A', 'null'...) thành ô trống, kèm bỏ khoảng trắng thừa, làm trước khi ép kiểu. |
| `decimal_comma_columns` | danh sách chuỗi |  |  | Cột số dạng 1.234,5 (dấu phẩy thập phân), đổi thành 1234.5 trước khi ép kiểu. |
| `day_first_columns` | danh sách chuỗi |  |  | Cột ngày dạng 29/11/2026 (ngày trước, tháng sau), đổi thành 2026-11-29 trước khi ép kiểu. |

### `normalize_values` – Chuẩn hoá giá trị văn bản

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `strip_whitespace` | true/false |  | `true` | Bỏ khoảng trắng thừa ở đầu, cuối và giữa. |
| `na_values` | danh sách chuỗi |  |  | Ký hiệu thiếu ('N/A', 'null'...) thành ô trống. |
| `drop_empty_columns` | danh sách chuỗi |  |  | Bỏ các cột này nếu sau khi làm sạch không còn giá trị nào. |

### `handle_nulls` – Xử lý giá trị thiếu (thứ tự: fill_stat → fill → drop)

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `fill_stat` | object |  |  | Điền theo thống kê của cột. |
| `fill` | object |  |  | Điền giá trị cố định: {cột: giá_trị}. |
| `drop_subset` | danh sách chuỗi |  |  | Xoá dòng bị null ở các cột này. |
| `drop_how` | `any` \| `all` |  | `'any'` |  |

### `drop_duplicates` – Loại dòng trùng

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `subset` | danh sách chuỗi |  |  | Cột dùng để xác định trùng. Bỏ trống = mọi cột. |
| `keep` | `first` \| `last` \| `false` |  | `'first'` | false = bỏ mọi dòng trùng. |

### `rename_columns` – Đổi tên cột

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `mapping` | object | có |  | {tên_cũ: tên_mới}. |

### `filter_rows` – Lọc dòng (các điều kiện kết hợp bằng AND)

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `conditions` | danh sách object | có |  |  |

### `join` – Join với một nguồn khác

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `right` | bước extractor `{type, params}` | có |  | Nguồn bên phải: một bước extractor {type, params}. |
| `on` | chuỗi hoặc danh sách chuỗi |  |  | Cột khoá chung. Hoặc dùng left_on + right_on. |
| `left_on` | chuỗi hoặc danh sách chuỗi |  |  |  |
| `right_on` | chuỗi hoặc danh sách chuỗi |  |  |  |
| `how` | `left` \| `inner` \| `right` \| `outer` |  | `'left'` |  |
| `suffixes` | danh sách chuỗi |  | `['', '_right']` | Hậu tố khi trùng tên cột. |

Ràng buộc thêm: cần `on`, **hoặc** cả `left_on` và `right_on`.

### `aggregate` – Gom nhóm và tính toán

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `group_by` | danh sách chuỗi | có |  |  |
| `salt_column` | chuỗi |  |  | High-cardinality salt column for splitting hot keys during distributed aggregation. |
| `buckets` | integer |  |  | Number of hash buckets; required when salt_column is set. |
| `aggs` | object | có |  | {tên_cột_kết_quả: [cột_nguồn, hàm]}. |

Ràng buộc thêm: cần `on`, **hoặc** cả `left_on` và `right_on`.

## Load (`load.type`)

### `parquet_s3` – Write Parquet to Amazon S3

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `bucket` | chuỗi | có |  |  |
| `region` | chuỗi |  | `'us-east-1'` |  |
| `dataset` | chuỗi |  | `'data'` |  |
| `prefix` | chuỗi |  | `'curated'` |  |
| `compression` | `snappy` \| `gzip` \| `brotli` \| `zstd` \| `lz4` |  | `'snappy'` |  |

### `parquet_minio` – Ghi Parquet vào MinIO/S3 theo tenant_id/năm/tháng/ngày

| Tham số | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `bucket` | chuỗi | có |  | Tự tạo nếu chưa có. |
| `dataset` | chuỗi |  | `'data'` | Tên file (không gồm đuôi). Chỉ chữ, số, _ . - |
| `prefix` | chuỗi |  | `''` | Thư mục đứng trước tenant_id. |
| `compression` | `snappy` \| `gzip` \| `brotli` \| `zstd` \| `lz4` \| `none` |  | `'snappy'` |  |
| `partition_by` | chuỗi hoặc danh sách chuỗi |  | `[]` | Cột phân vùng Hive, ví dụ partition_by gồm event_date. |
| `max_rows_per_file` | integer |  |  | Giới hạn số dòng mỗi file Parquet để tránh file quá lớn. |
| `endpoint` | chuỗi |  |  | host:port của MinIO/S3. Bỏ trống = lấy từ biến môi trường MINIO_ENDPOINT. |
| `access_key` | chuỗi |  |  | Khuyến nghị dùng ${MINIO_ACCESS_KEY}, không ghi thẳng khoá vào cấu hình. |
| `secret_key` | chuỗi |  |  | Khuyến nghị dùng ${MINIO_SECRET_KEY}. |
| `secure` | true/false |  |  | true = HTTPS. |
