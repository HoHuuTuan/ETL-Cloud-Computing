#!/usr/bin/env bash

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

COMPOSE=(
    sudo docker compose
    -f docker-compose.yml
    -f docker-compose.aws.yml
)

MODE="${1:---check}"
EXPECTED_COMMIT="${2:-}"

if [[ "$MODE" == "--check" && -z "$EXPECTED_COMMIT" ]]; then
    EXPECTED_COMMIT=$(git rev-parse HEAD)
fi

if [[ "$MODE" == "--apply" && -z "$EXPECTED_COMMIT" ]]; then
    echo "[FAIL] Deployment requires an approved Git commit"
    echo "Usage: ./scripts/deploy.sh --apply <commit>"
    exit 1
fi

echo "========================================"
echo "        ETL DEPLOYMENT SYSTEM"
echo "========================================"

if [[ "$MODE" != "--check" && "$MODE" != "--apply" ]]; then
    echo "Usage: deploy.sh --check|--apply [commit]"
    exit 1
fi

echo "[1/6] Checking Git repository..."

BRANCH=$(git branch --show-current)
CURRENT_COMMIT=$(git rev-parse HEAD)

if [[ "$BRANCH" != "production" ]]; then
    echo "[FAIL] Expected production branch"
    exit 1
fi

if [[ ! "$EXPECTED_COMMIT" =~ ^[0-9a-f]{7,40}$ ]]; then
    echo "[FAIL] Invalid commit ID"
    exit 1
fi

TARGET_COMMIT=$(git rev-parse --verify "${EXPECTED_COMMIT}^{commit}")

if [[ "$CURRENT_COMMIT" != "$TARGET_COMMIT" ]]; then
    echo "[FAIL] Unexpected Git commit"
    exit 1
fi

if ! git diff --quiet || ! git diff --cached --quiet; then
    echo "[FAIL] Modified tracked files detected"
    exit 1
fi

echo "[PASS] Branch: $BRANCH"
echo "[PASS] Commit: $CURRENT_COMMIT"

echo "[2/6] Checking rollback availability..."

./scripts/rollback.sh --check

echo "[3/6] Checking current system..."

"${COMPOSE[@]}" config --quiet
./scripts/health-check.sh

echo "[PASS] Current system is healthy"

if [[ "$MODE" == "--check" ]]; then
    echo "========================================"
    echo "DEPLOYMENT PRE-CHECK PASSED"
    echo "No containers have been changed."
    echo "========================================"
    exit 0
fi

echo "[4/6] Building application images..."

BUILD_DIR=$(mktemp -d)
trap 'rm -rf "$BUILD_DIR"' EXIT

git archive "$CURRENT_COMMIT" | tar -x -C "$BUILD_DIR"

sudo docker build \
    --label org.opencontainers.image.revision="$CURRENT_COMMIT" \
    -t etl-backend:local \
    "$BUILD_DIR"

sudo docker build \
    --label org.opencontainers.image.revision="$CURRENT_COMMIT" \
    -t etl-frontend:aws \
    "$BUILD_DIR/frontend"

sudo docker run --rm --network none \
    etl-backend:local python -m pip check

echo "[PASS] Docker images built successfully"

rollback_on_failure() {
    echo "[ERROR] Deployment failed"
    echo "Starting automatic rollback..."

    if ./scripts/rollback.sh --apply; then
        echo "ROLLBACK COMPLETED"
    else
        echo "CRITICAL: ROLLBACK FAILED"
    fi

    exit 1
}

echo "[5/6] Deploying application containers..."

"${COMPOSE[@]}" up -d \
    --no-deps \
    --no-build \
    --pull never \
    --force-recreate \
    api worker frontend || rollback_on_failure

echo "[6/6] Running post-deployment checks..."

for attempt in {1..12}
do
    echo "Health check attempt $attempt/12"

    if ./scripts/health-check.sh; then

        for service in api worker frontend
        do
            container_id=$("${COMPOSE[@]}" ps -q "$service") \
                || rollback_on_failure

            revision=$(sudo docker inspect \
                --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' \
                "$container_id") || rollback_on_failure

            if [[ "$revision" != "$CURRENT_COMMIT" ]]; then
                echo "[FAIL] Incorrect revision: $service"
                rollback_on_failure
            fi

            echo "[PASS] $service revision verified"
        done

        echo "========================================"
        echo "DEPLOYMENT SUCCESSFUL"
        echo "Commit: $CURRENT_COMMIT"
        echo "========================================"
        exit 0
    fi

    sleep 5
done

rollback_on_failure
