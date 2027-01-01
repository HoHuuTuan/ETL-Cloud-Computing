#!/usr/bin/env bash

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

COMPOSE=(
    sudo docker compose
    -f docker-compose.yml
    -f docker-compose.aws.yml
    -f docker-compose.rollback.yml
)

MODE="${1:---check}"

echo "========================================"
echo "        ETL ROLLBACK SYSTEM"
echo "========================================"

echo "[1/4] Checking rollback images..."

for image in \
    etl-backend:rollback-day6 \
    etl-worker:rollback-day6 \
    etl-frontend:rollback-day6
do
    if ! sudo docker image inspect "$image" >/dev/null 2>&1
    then
        echo "[FAIL] Missing image: $image"
        exit 1
    fi

    echo "[PASS] Found $image"
done

echo "[2/4] Checking rollback revision..."

EXPECTED_COMMIT=$(git rev-parse '82f5f8a^{commit}')

for image in etl-backend:rollback-day6 etl-worker:rollback-day6
do
    REVISION=$(sudo docker image inspect "$image" \
        --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')

    if [[ "$REVISION" != "$EXPECTED_COMMIT" ]]; then
        echo "[FAIL] Incorrect revision: $image"
        exit 1
    fi

    echo "[PASS] $image revision $REVISION"
done

echo "[3/4] Validating Docker Compose..."

"${COMPOSE[@]}" config --quiet

echo "[PASS] Docker Compose configuration valid"

if [[ "$MODE" == "--check" ]]; then
    echo "ROLLBACK PRE-CHECK PASSED"
    echo "No containers have been changed."
    exit 0
fi

if [[ "$MODE" != "--apply" ]]; then
    echo "Usage: rollback.sh --check or --apply"
    exit 1
fi

echo "[4/4] Restoring application containers..."

"${COMPOSE[@]}" up -d \
    --no-deps \
    --no-build \
    --pull never \
    --force-recreate \
    api worker frontend

echo "Waiting for services..."

for attempt in {1..12}
do
    echo "Health check attempt $attempt/12"

    if ./scripts/health-check.sh; then
        echo "========================================"
        echo "ROLLBACK HEALTH CHECK PASSED"
        echo "========================================"
        exit 0
    fi

    sleep 5
done

echo "[FAIL] Rollback health check failed"
exit 1
