#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

export NODE_ENV="production"
export APP_ENV="development"
export PORT="${E2E_PORT:-3105}"
export DATABASE_URL="${DATABASE_URL:-postgresql://chatpdf:chatpdf_dev_password@127.0.0.1:54335/chatpdf_dev}"
export DB_DRIVER="pg"
export NEXT_BASE_URL="http://127.0.0.1:${PORT}"
export DEV_AUTH_ENABLED="1"
export LOCAL_AI_MODE="1"
export LOCAL_STORAGE_DIR="${LOCAL_STORAGE_DIR:-$ROOT_DIR/.local-preview/storage}"
export ENABLE_DEV_PROFILER="1"
export NEXT_PUBLIC_S3_BUCKET_NAME="${NEXT_PUBLIC_S3_BUCKET_NAME:-chat-pdf-local}"
export AWS_REGION="${AWS_REGION:-us-east-1}"
export PINECONE_API_KEY="${PINECONE_API_KEY:-local-dev-placeholder}"
export NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY="${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:-pk_test_local_dev_placeholder}"
export NEXT_PUBLIC_CLERK_SIGN_IN_URL="/sign-in"
export NEXT_PUBLIC_CLERK_SIGN_UP_URL="/sign-up"
export NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL="/"
export NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL="/"

if [[ ! -f ".next/BUILD_ID" ]]; then
  pnpm build
fi

bun scripts/devseed.ts
exec ./node_modules/.bin/next start -H 127.0.0.1 -p "$PORT"
