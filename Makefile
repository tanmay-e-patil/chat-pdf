SHELL := /usr/bin/env bash
.PHONY: help test test-integration test-e2e bench perf bundle-budget dev-up dev-down seed preview verify

LOCAL_DB_URL ?= postgresql://chatpdf:chatpdf_dev_password@127.0.0.1:54335/chatpdf_dev
TEST_DATABASE_URL ?= $(LOCAL_DB_URL)

BUILD_ENV := APP_ENV=development \
	DEV_AUTH_ENABLED=1 \
	DATABASE_URL="$(TEST_DATABASE_URL)" \
	NEXT_PUBLIC_S3_BUCKET_NAME=$${NEXT_PUBLIC_S3_BUCKET_NAME:-chat-pdf-local} \
	AWS_REGION=$${AWS_REGION:-us-east-1} \
	PINECONE_API_KEY=$${PINECONE_API_KEY:-local-dev-placeholder} \
	NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:-pk_test_local_dev_placeholder} \
	NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in \
	NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up \
	NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL=/ \
	NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL=/

help: ## Show available targets
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

dev-up: ## Start local Docker dependencies (Postgres on 127.0.0.1:54335)
	@if [ "$${SKIP_DOCKER:-0}" != "1" ]; then \
		docker compose -f compose.dev.yaml up -d --wait; \
	fi

dev-down: ## Stop local Docker dependencies
	docker compose -f compose.dev.yaml down

seed: dev-up ## Migrate and idempotently seed local dev DB + PDF fixtures
	DATABASE_URL="$(LOCAL_DB_URL)" LOCAL_STORAGE_DIR="$${LOCAL_STORAGE_DIR:-.local-preview/storage}" bun scripts/devseed.ts

test: ## Fast loop: format check, typecheck, lint, unit tests
	pnpm format:check
	pnpm typecheck
	pnpm lint
	bun test src/

test-integration: dev-up ## Real-Postgres integration tests (uses isolated temp DB)
	TEST_DATABASE_URL="$(TEST_DATABASE_URL)" bun test tests/integration/

test-e2e: dev-up ## Real headless browser Playwright smoke tests
	DATABASE_URL="$(LOCAL_DB_URL)" pnpm exec playwright test

bench: ## Hot-path microbenchmarks with allocation estimates
	bun scripts/bench.ts

bundle-budget: ## Verify client JS/CSS and Lambda bundle size budgets
	bun scripts/check-bundle-budget.ts

perf: dev-up ## Isolated-DB end-to-end latency SLO & cache-hit verification
	@if [ ! -f .next/BUILD_ID ]; then $(BUILD_ENV) pnpm build; fi
	PERF_DATABASE_URL="$(TEST_DATABASE_URL)" bun scripts/perfcheck.ts

preview: ## Boot full-stack local & Tailscale-accessible dev preview (set DEV_HMR=1 for HMR)
	bash scripts/preview.sh

verify: test ## Single pre-commit gate: test + build + lambda + bundle budget + integration tests
	$(BUILD_ENV) pnpm build
	pnpm build:ingestion-lambda
	$(MAKE) bundle-budget
	$(MAKE) test-integration
