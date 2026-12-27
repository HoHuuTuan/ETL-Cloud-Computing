# Backend(mở terminal 1)
``` bash
- Bước 1:  python -m venv .venv # Tạo .venv
- Bước 2: .venv\Scripts\Activate.ps1 # Chạy venv
- Bước 3:  cp .env.example .env # Tạo .env
- Bước 4: docker compose up -d # Chạy docker
- Bước 5: docker compose ps # Kiểm tra containers đang chạy
- Bước 6: python -m uvicorn etl.api:app --reload --port 8000 # chạy kết nối api với frontend
```
# Frontend (mở terminal 2)
``` bash
- Bước 1: cd frontend
- Bước 2: npm install
- Bước 3: npm run dev      # Chạy frontend với http://localhost:5173
```