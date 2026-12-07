# Giai đoạn 2 – Worker, hàng đợi, lập lịch (phần Người 1)

## Luồng một job
```
API / Scheduler ──submit_job()──► PostgreSQL (jobs: queued) ──job_id──► Redis (pending)
                                                                          │ BLMOVE
Worker (stateless, N bản sao) ◄───────────────────────────────────────── processing (lease)
  1. store.claim()  – UPDATE nguyên tử: chỉ 1 worker thắng (kể cả khi tin nhắn giao trùng)
  2. chạy ETL: Extract → Transform → Load  (ghi s3://bucket/<tenant>/<Y>/<M>/<D>/<dataset>-<job_id>.parquet)
  3. thành công → jobs: succeeded + ack      | lỗi tạm thời → retrying + đẩy lại với backoff
     lỗi vĩnh viễn → failed + ack            | hết số lần thử → dead + dead-letter queue
```
Tin nhắn chỉ chứa `job_id` + `tenant_id`. Cấu hình pipeline nằm trong `jobs.config` (giữ nguyên `${ENV}`, nên mật khẩu không vào DB).

## Các bảo đảm và cách đạt được
| Yêu cầu (kế hoạch) | Cách làm | Test chứng minh |
|---|---|---|
| Worker stateless | Trạng thái ở PostgreSQL, dữ liệu ở object storage, không ghi đĩa | `test_two_concurrent_workers_run_job_exactly_once` |
| Idempotent | Đường dẫn kết quả gắn `job_id`; `run_date` cố định lúc tạo job → chạy lại ghi đè đúng file cũ | `test_idempotent_rerun_overwrites_same_object`, `test_run_date_is_fixed_at_submit_time` |
| Job không mất khi worker bị tắt | Tin nhắn nằm trong `processing` tới khi ack; hết visibility timeout → `requeue_stale()` trả về hàng đợi; heartbeat gia hạn lease cho job chạy lâu | `test_job_survives_worker_crash`, `test_heartbeat_keeps_long_job_from_being_stolen`, và chạy thật `kill -9` với Redis thật (xem dưới) |
| Worker "ma" không ghi đè | Mọi lệnh ghi trạng thái kèm `locked_by = worker_id` (fencing) | `test_zombie_worker_cannot_overwrite_new_owner` |
| Retry có backoff | `base * 2^(lần-1)`, trần `backoff_cap`, jitter ±20% | `test_transient_error_retries_with_exponential_backoff`, `test_backoff_delay_grows_and_is_capped` |
| Dead-letter | Hết `max_attempts` → `dead` + `queue.dead_letters()`; chạy lại bằng `etl.cli dlq --retry <id>` | `test_exhausted_retries_go_to_dead_letter_then_can_be_requeued` |
| Không phí lần thử vào lỗi vĩnh viễn | `is_transient()`: ValueError/KeyError/4xx/thiếu file → `failed` ngay | `test_permanent_error_fails_immediately_without_retry`, `test_error_classification` |
| Log có cấu trúc | JSON, mỗi dòng có `job_id`, `tenant_id`, `worker_id`, `attempt`; đồng thời ghi `job_logs` cho dashboard | `test_worker_logs_carry_job_and_tenant` |
| Producer lỗi giữa chừng | Job `queued` quá `orphan_after` mà không có tin nhắn → worker tự đẩy lại | `test_sweep_requeues_orphan_job_whose_message_was_lost` |
| Idempotency key khi submit | `submit_job(job_id=...)`: gọi lại không tạo job/tin nhắn trùng; scheduler dùng job_id theo `(lịch, tenant, ngày)` | `test_submit_with_same_job_id_is_idempotent`, `test_scheduled_submit_is_idempotent_per_logical_date` |

## Trạng thái job
`queued → running → succeeded` · `running → retrying → running …` · `running → failed` (lỗi vĩnh viễn) · `running → dead` (hết lần thử / worker chết liên tục).

## Nguồn dữ liệu mới
- `api`: REST JSON, phân trang `page` / `offset` / `next_link`, `record_path`, retry 429/5xx/lỗi mạng với backoff, `max_pages`, **chặn SSRF** (chỉ http/https, không gọi vào IP nội bộ, không theo redirect). Token đặt dạng `Bearer ${API_TOKEN}`.
- `sql` từ xa (PostgreSQL/MySQL): thêm `connect_timeout` (mặc định 10s) và `pool_pre_ping` để worker không treo khi DB từ xa không phản hồi. Lỗi kết nối được xếp là *tạm thời* → retry.

## Lập lịch
`schedules.yaml` + `etl/scheduler/airflow_dag.py` (DAG `submit → wait`) hoặc `etl/scheduler/prefect_flow.py`. Scheduler chỉ đẩy job vào hàng đợi; Airflow retry không tạo job trùng nhờ `job_id` xác định. Hai file này **chưa chạy thử với Airflow/Prefect thật**; phần logic (`schedules.py`) đã có test.

## Triển khai (phối hợp Người 2)
- Chạy worker: `python -m etl.cli worker` (xử lý SIGTERM: xong job đang chạy rồi dừng). Mỗi bản sao một tiến trình.
- Tín hiệu auto-scale: độ dài `pending` (`queue.sizes()`). `ETL_VISIBILITY_TIMEOUT` phải > `lease_seconds` (300s mặc định).
- Nhiều worker → dùng URL pooler cho `JOBS_DB_URL` (PgBouncer / Supabase pooler).
- Cloud Run cần "CPU luôn cấp phát" cho service worker (vòng lặp nền), hoặc dùng Cloud Run Jobs; Cloud Tasks (đẩy qua HTTP) cần thêm một adapter `Queue` – giao diện đã tách sẵn trong `etl/jobs/queue.py`.

## Việc cần Người 3 / cả nhóm chốt
- Bảng `jobs` và `job_logs` (định nghĩa trong `etl/jobs/store.py`) đã có `tenant_id`; cần viết policy RLS và chuyển sang migration (Alembic/Supabase). Worker dùng tài khoản dịch vụ; API/dashboard phải đi qua RLS.
- API cần gọi `submit_job(...)`. `job.json` của frontend chưa được chuyển thành cấu hình pipeline `{extract, transform, load}`: phần `transform.steps` đã đúng hợp đồng, còn `source`/`destination` cần bộ chuyển đổi (file → `minio`, DB đích cần một loader `sql` chưa có).
- Giới hạn tenant: extractor `minio`/`sql` hiện không ép `object_name`/câu SQL nằm trong phạm vi tenant; khi mở cho người dùng tự cấu hình cần kiểm tra thêm ở tầng API.
