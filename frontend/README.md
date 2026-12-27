# ETL Studio – Frontend

Giao diện React + Vite dùng API Python trong `etl/api.py` để đăng nhập, đọc tệp, làm sạch và xuất dữ liệu. Cần chạy backend cùng lúc.

```powershell
# Terminal 1, từ thư mục gốc dự án
python -m uvicorn etl.api:app --host 127.0.0.1 --port 8000

# Terminal 2
cd frontend
npm install
npm run dev      # http://localhost:5173
```

Nếu chạy frontend Docker ở `http://localhost:8080`, Nginx chuyển `/api` sang `host.docker.internal:8000`. Khi đó khởi động backend bằng `python -m uvicorn etl.api:app --host 0.0.0.0 --port 8000`.

## Luồng làm việc

1. **Nguồn dữ liệu**
   - Tệp dữ liệu: chọn tệp từ máy (kéo thả được) hoặc nhập đường dẫn http(s). Hỗ trợ Excel (.xlsx), CSV, JSON, JSON Lines; tự nhận bảng mã, ký tự phân tách và kiểu cột.
   - Cơ sở dữ liệu (PostgreSQL, MySQL, SQL Server): nhập thông tin kết nối.
2. **Làm sạch** (`/lam-sach`) – xem trạng thái các bước tự động và cấu hình thêm lọc dòng, đổi tên/kiểu cột, ghép bảng hoặc tổng hợp dữ liệu.
   Quy trình tự động dùng các module của backend (`normalize_values`, `rename_columns`, `drop_duplicates`, `cast_types`, `handle_nulls`):
   1. Chuẩn hoá giá trị: bỏ khoảng trắng thừa, coi "N/A", "null"… là ô trống, bỏ cột không có dữ liệu, đổi số kiểu Việt Nam (`1.250.000`, `12,5`) và ngày dạng `29/11/2026` sang dạng chuẩn.
   2. Chuẩn hoá tên cột: chữ thường, không dấu, nối bằng `_` (vd. `Ngày tạo` → `ngay_tao`).
   3. Nhận diện kiểu dữ liệu: cột văn bản chứa toàn số, đúng/sai hoặc ngày hợp lệ được chuyển sang kiểu tương ứng. Giá trị có số 0 ở đầu (mã, số điện thoại) và dãy số dài hơn 15 chữ số giữ dạng văn bản.
   4. Loại dòng trùng lặp, giữ lần xuất hiện đầu tiên.
   5. Bỏ dòng hoàn toàn trống và dòng thiếu mã định danh (cột `id`, `ma_…` gần như không lặp).
   6. Xử lý giá trị thiếu: cột số điền trung vị, cột đúng/sai điền giá trị phổ biến nhất, cột phân loại điền "Không xác định". Cột thiếu quá 30% được giữ trống.

   Trang hiển thị số dòng, cột, ô trống trước/sau, chi tiết từng bước và cho so sánh với dữ liệu gốc.
3. **Xuất dữ liệu** (`/xuat`)
   - Tải tệp sạch: Excel (.xlsx), CSV (có tuỳ chọn hiển thị đúng tiếng Việt trong Excel), JSON, JSON Lines.
   - Đẩy vào cơ sở dữ liệu: nhập thông tin đích và tải cấu hình công việc (`.job.json`). Phần `transform.steps` dùng đúng tham số của các module backend (kiểm tra được bằng `validate_config`); phần `transform.prepare` mô tả bước chuẩn hoá lúc đọc dữ liệu.

## Phạm vi hiện tại

- Tệp được lưu riêng trong trình duyệt theo tài khoản; backend xử lý trích xuất, làm sạch và xuất dữ liệu.
- Thanh quy trình cho phép bấm để chuyển giữa Nguồn dữ liệu, Làm sạch và Xuất dữ liệu. Xóa luồng sẽ đưa về trang Nguồn dữ liệu.
- Luồng có thể tạo, đổi tên, xóa và chọn riêng. Các thao tác bổ sung nằm ở trang Làm sạch.
- Nguồn và đích là cơ sở dữ liệu mới chỉ có phần giao diện. Việc kết nối thật cần máy chủ xử lý ở bước sau.
- Tệp đã nhập được lưu trong IndexedDB của trình duyệt. Cấu hình luồng được lưu trong localStorage. Mật khẩu không được lưu.

## Cấu trúc

```
src/
  pages/       SourcePage · TransformPage (làm sạch) · OutputPage
  components/  DataTable · inputs · ui · Icon
  lib/         autoclean (lập quy trình làm sạch) · engine (các module + xuất CSV/JSON)
               parse (đọc tệp) · store (luồng, dữ liệu) · filestore (IndexedDB) · connections · util
```
