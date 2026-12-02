# ETL Studio – Frontend (React + Vite)

Giao diện thiết kế và vận hành cho bộ ETL trong repo này. Không cần sửa hay thêm gì ở backend.

```powershell
cd frontend
npm install      # lần đầu
npm run dev      # http://localhost:5173
```

## Ba khu vực làm việc

| Khu vực | Gồm | Tương ứng trong backend |
|---|---|---|
| **Thiết kế ETL** | Luồng điều khiển, Luồng dữ liệu, YAML, Hộp công cụ, Thuộc tính, thanh Kết nối | `tenants.yaml` (thứ tự chạy), `pipelines/*.yaml`, các module `@register`, biến `${...}` / `MINIO_*` |
| **Mô hình dữ liệu** | Nguồn dữ liệu, Data Source View, Khối (Cube) với chỉ số đo, chiều, tính toán, KPI và truy vấn; Chiều (Dimension) với thuộc tính và phân cấp | Các dataset Parquet do `parquet_minio` ghi ra |
| **Vận hành** | Object Explorer, Lịch sử chạy, Lịch chạy (Job), Triển khai | Log của `etl.cli run-all`, cron / Task Scheduler, các tệp cần ghi lại vào repo |

Backend chưa có tầng mô hình phân tích. Mô hình được lưu trong giao diện (có thể xuất `analysis_model.json`). Tab **Truy vấn** của mỗi khối sinh câu SQL DuckDB đọc trực tiếp các tệp Parquet trên MinIO. Khi chọn "Tất cả tenant", câu SQL ghép dữ liệu theo từng tenant để không bị trộn lẫn.

## Dữ liệu lấy từ đâu

Lúc chạy, frontend chỉ đọc các tệp sau trong repo: `schema/pipeline.schema.json`, `docs/PIPELINE_CONTRACT.md`, `pipelines/*.yaml`, `tenants.yaml`, `.env.example`, `docker-compose.yml`, `sample_data/*.csv`.

Mọi chỉnh sửa được lưu trong trình duyệt. CLI đọc tệp trên đĩa, nên sau khi sửa cần lưu tệp tương ứng: nút **Lưu YAML**, hoặc tab **Vận hành › Triển khai**.

## Cấu trúc

```
src/
  pages/       EtlWorkspace · ModelWorkspace · OpsWorkspace
  components/  shell (panel, cây) · StepForm · fields · ui · CreatePipelineModal
  lib/         contract (schema + kiểm tra) · model (DSV, cube, SQL) · store (workspace)
               render · yamlio · cli · logparse · envcheck · labels · lint · summary
```
