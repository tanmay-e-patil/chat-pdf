#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

PORT="${PORT:-3040}"
HOST="${HOST:-0.0.0.0}"
DEV_HMR="${DEV_HMR:-0}"
LOCAL_DB_URL="${LOCAL_DATABASE_URL:-postgresql://chatpdf:chatpdf_dev_password@127.0.0.1:54335/chatpdf_dev}"
LOCAL_STORAGE="${LOCAL_STORAGE_DIR:-$ROOT_DIR/.local-preview/storage}"
DEV_EMAIL="${DEV_AUTH_EMAIL:-dev@chatpdf.local}"
DEV_PASSWORD="${DEV_AUTH_PASSWORD:-chatpdf-dev-pass}"
DEV_USER_ID="${DEV_AUTH_USER_ID:-user_dev_chatpdf}"
PRIMARY_CHAT_ID="11111111-1111-4111-8111-111111111101"

SERVER_PID=""
cleanup() {
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    echo ""
    echo "Stopping preview server (pid $SERVER_PID)..."
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "==> Starting local Postgres (compose.dev.yaml)..."
docker compose -f compose.dev.yaml up -d --wait

# Non-interactive Infisical probe (never hangs on login prompt).
INFISICAL_PREFIX=()
if [[ "${SKIP_INFISICAL:-0}" != "1" ]] && command -v infisical >/dev/null 2>&1; then
  if [[ -n "${INFISICAL_TOKEN:-}" ]] || infisical user get token </dev/null >/dev/null 2>&1; then
    if infisical run --env=dev -- true </dev/null >/dev/null 2>&1; then
      echo "==> Infisical auth detected; injecting dev secrets (local overrides pinned after)."
      INFISICAL_PREFIX=(infisical run --env=dev --)
    else
      echo "==> Infisical logged in, but 'dev' env unavailable; using standalone local preview config."
    fi
  fi
fi

# Local overrides ALWAYS come after secret injection so cloud secrets can never hijack local preview.
PINNED_ENV=(
  "APP_ENV=development"
  "DATABASE_URL=${LOCAL_DB_URL}"
  "DB_DRIVER=pg"
  "PORT=${PORT}"
  "NEXT_BASE_URL=http://localhost:${PORT}"
  "DEV_AUTH_ENABLED=1"
  "DEV_AUTH_EMAIL=${DEV_EMAIL}"
  "DEV_AUTH_PASSWORD=${DEV_PASSWORD}"
  "DEV_AUTH_USER_ID=${DEV_USER_ID}"
  "LOCAL_STORAGE_DIR=${LOCAL_STORAGE}"
  "LOCAL_AI_MODE=1"
  "ENABLE_DEV_PROFILER=1"
  "AWS_INGESTION_LAMBDA_NAME="
  "NEXT_PUBLIC_S3_BUCKET_NAME=${NEXT_PUBLIC_S3_BUCKET_NAME:-chat-pdf-local}"
  "AWS_REGION=${AWS_REGION:-us-east-1}"
  "PINECONE_API_KEY=${PINECONE_API_KEY:-local-dev-placeholder}"
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:-pk_test_local_dev_placeholder}"
  "NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in"
  "NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up"
  "NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL=/"
  "NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL=/"
)

echo "==> Running idempotent database migrations & dev seed..."
env "${PINNED_ENV[@]}" bun scripts/devseed.ts

if [[ "$DEV_HMR" == "1" ]]; then
  echo "==> Starting Next.js dev server with HMR on ${HOST}:${PORT}..."
  if [[ ${#INFISICAL_PREFIX[@]} -gt 0 ]]; then
    "${INFISICAL_PREFIX[@]}" env "${PINNED_ENV[@]}" NODE_ENV=development \
      ./node_modules/.bin/next dev --turbopack -H "$HOST" -p "$PORT" &
  else
    env "${PINNED_ENV[@]}" NODE_ENV=development \
      ./node_modules/.bin/next dev --turbopack -H "$HOST" -p "$PORT" &
  fi
else
  if [[ "${SKIP_BUILD:-0}" != "1" ]] || [[ ! -f ".next/BUILD_ID" ]]; then
    echo "==> Building Next.js app for fast local preview..."
    env "${PINNED_ENV[@]}" pnpm build
  fi
  echo "==> Starting Next.js preview server on ${HOST}:${PORT}..."
  if [[ ${#INFISICAL_PREFIX[@]} -gt 0 ]]; then
    "${INFISICAL_PREFIX[@]}" env "${PINNED_ENV[@]}" NODE_ENV=production \
      ./node_modules/.bin/next start -H "$HOST" -p "$PORT" &
  else
    env "${PINNED_ENV[@]}" NODE_ENV=production \
      ./node_modules/.bin/next start -H "$HOST" -p "$PORT" &
  fi
fi
SERVER_PID=$!

echo "==> Waiting for http://127.0.0.1:${PORT}/healthz ..."
for _ in $(seq 1 120); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "Preview server exited prematurely." >&2
    exit 1
  fi
  if curl -fsS "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

if ! curl -fsS "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1; then
  echo "Timed out waiting for /healthz" >&2
  exit 1
fi

TS_DNS=""
TS_IP=""
if command -v tailscale >/dev/null 2>&1; then
  TS_IP="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"
  TS_DNS="$(tailscale status --self --json 2>/dev/null | node -e '
    let s = "";
    process.stdin.on("data", c => s += c);
    process.stdin.on("end", () => {
      try {
        const d = JSON.parse(s);
        const name = d?.Self?.DNSName || "";
        process.stdout.write(name.replace(/\.$/, ""));
      } catch {}
    });
  ' 2>/dev/null || true)"
fi

echo ""
echo "=================================================================="
echo " ChatPDF Local Preview Ready"
echo "=================================================================="
echo " Local URL:      http://localhost:${PORT}"
if [[ -n "$TS_DNS" ]]; then
  echo " Tailscale DNS:  http://${TS_DNS}:${PORT}"
fi
if [[ -n "$TS_IP" ]]; then
  echo " Tailscale IP:   http://${TS_IP}:${PORT}"
fi
echo ""
echo " Dev Login:      http://localhost:${PORT}/sign-in"
echo "   Email:        ${DEV_EMAIL}"
echo "   Password:     ${DEV_PASSWORD}"
echo " Seeded Chat:    http://localhost:${PORT}/chat/${PRIMARY_CHAT_ID}"
echo ""
echo " Healthz:        http://localhost:${PORT}/healthz"
echo " Metrics:        http://localhost:${PORT}/metrics"
echo " Dev Profiler:   http://localhost:${PORT}/debug/profile"
echo "                 (add ?cpuMs=300 for a V8 CPU profile sample)"
if [[ -n "$TS_DNS" ]]; then
  echo ""
  echo " Secure-context options (if testing HTTPS-only browser features):"
  echo "   SSH tunnel:   ssh -N -L ${PORT}:127.0.0.1:${PORT} ${USER}@${TS_DNS}"
  echo "   Tailscale:    tailscale serve --bg ${PORT}  ->  https://${TS_DNS}"
fi
echo "=================================================================="
echo "Press Ctrl-C to stop."

wait "$SERVER_PID"
