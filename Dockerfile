FROM python:3.12-slim

WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUTF8=1

COPY requirements.txt .

RUN python -m pip install --no-cache-dir --upgrade pip \
    && python -m pip install --no-cache-dir -r requirements.txt

COPY etl/ ./etl/
COPY pipelines/ ./pipelines/
COPY sample_data/ ./sample_data/

CMD ["python", "-m", "etl.cli", "worker"]