#!/usr/bin/env bash

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

COMPOSE=(
    sudo docker compose
    -f docker-compose.yml
    -f docker-compose.aws.yml
)

echo "========================================"
echo "       ETL SYSTEM HEALTH CHECK"
echo "========================================"

echo "[1/4] Checking Docker containers..."

for service in mysql postgres redis minio api worker frontend
do
    container_id=$("${COMPOSE[@]}" ps -q "$service")

    if [ -z "$container_id" ]; then
        echo "[FAIL] $service is not running"
        exit 1
    fi

    status=$(sudo docker inspect \
        --format '{{.State.Status}}' "$container_id")

    if [ "$status" != "running" ]; then
        echo "[FAIL] $service: $status"
        exit 1
    fi

    echo "[PASS] $service is running"
done

echo "[2/4] Checking database health..."

for service in mysql postgres redis
do
    container_id=$("${COMPOSE[@]}" ps -q "$service")

    health=$(sudo docker inspect \
        --format '{{.State.Health.Status}}' "$container_id")

    if [ "$health" != "healthy" ]; then
        echo "[FAIL] $service health: $health"
        exit 1
    fi

    echo "[PASS] $service is healthy"
done

echo "[3/4] Checking Nginx..."

response=$(curl -fsS --max-time 10 \
    http://localhost/health)

if [ "$response" != "OK" ]; then
    echo "[FAIL] Nginx health check"
    exit 1
fi

echo "[PASS] Nginx health check"

echo "[4/4] Checking FastAPI..."

"${COMPOSE[@]}" exec -T api python - <<'PY'
import json
import urllib.request

url = "http://127.0.0.1:8000/openapi.json"

with urllib.request.urlopen(url, timeout=10) as response:
    data = json.load(response)

    if response.status != 200 or "paths" not in data:
        raise SystemExit("[FAIL] FastAPI health check")

    print("[PASS] FastAPI is responding")
    print("API title:", data["info"]["title"])
    print("API paths:", len(data["paths"]))
PY

echo "========================================"
echo "ALL HEALTH CHECKS PASSED"
echo "========================================"
