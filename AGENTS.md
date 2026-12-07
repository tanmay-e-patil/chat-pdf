# Agent Guide — ChatPDF

## Package Manager & Tooling

- **Package manager:** `pnpm` (`pnpm@10.20.0`, see `packageManager` in `package.json`). Do not use `npm` or `yarn`, and respect `pnpm-workspace.yaml` policies.
- **Test runner:** `bun test` for unit & integration tests (with `tests/preload-server-only.ts` via `bunfig.toml`), Playwright (`pnpm exec playwright test`) for real-browser smoke tests.
- **Local database:** Isolated Postgres 16 via `compose.dev.yaml` on `127.0.0.1:54335` (`DATABASE_URL=postgresql://chatpdf:chatpdf_dev_password@127.0.0.1:54335/chatpdf_dev`).

## Canonical Commands (`Makefile`)

Always prefer the `Makefile` targets:

| Command | Purpose |
| --- | --- |
| `make test` | Fast loop: `pnpm format:check`, `pnpm typecheck`, `pnpm lint`, and unit tests (`bun test src/`). |
| `make test-integration` | Real-Postgres integration suite (`tests/integration/`). Automatically creates and drops an isolated temporary DB (`TEST_DATABASE_URL`). |
| `make test-e2e` | Real headless Chromium Playwright smoke suite (`tests/e2e/smoke.spec.ts`). Set `PLAYWRIGHT_BASE_URL` to test an already-running server. |
| `make bench` | Hot-path microbenchmarks (`scripts/bench.ts`) with ops/sec, ns/op, and allocation stats. |
| `make perf` | End-to-end latency SLO & `/metrics` cache-hit verification (`scripts/perfcheck.ts`) using an isolated temporary DB (`chatpdf_perf_<ts>`). Never mutates `chatpdf_dev`. |
| `make bundle-budget` | Verifies raw + gzipped Next.js JS/CSS and Lambda bundle budgets. |
| `make dev-up` / `make dev-down` | Start/stop `compose.dev.yaml` Postgres (port `54335`). |
| `make seed` | Migrate and idempotently seed `chatpdf_dev` and `.local-preview/storage` with valid PDF fixtures covering all UI states. |
| `make preview` | Boot full-stack local & Tailscale-accessible dev preview (`scripts/preview.sh`, default port `3040`; set `DEV_HMR=1` for Turbopack HMR). |
| `make verify` | Single pre-commit gate aligned with `.github/workflows/ci.yml`: `test` + `pnpm build` + `pnpm build:ingestion-lambda` + `bundle-budget` + `test-integration`. |

## Architecture & Guardrails

- **Document indexing boundary:** All Pinecone and `pdf-parse` usage is strictly owned by `src/lib/document-index` (enforced by ESLint `no-restricted-imports`).
- **Dual DB driver:** `src/lib/db/index.ts` uses `drizzle-orm/node-postgres` (`pg.Pool`) for local Postgres (`localhost`/`127.0.0.1` or `DB_DRIVER=pg`) and `drizzle-orm/neon-http` for Neon in production.
- **Dev-only features are hard-disabled in production:** `src/lib/dev-mode.ts` disables dev auth (`DEV_AUTH_ENABLED=1`), local storage (`LOCAL_STORAGE_DIR`), local grounded AI (`LOCAL_AI_MODE=1`), and the profiler (`/debug/profile` behind `ENABLE_DEV_PROFILER=1`) whenever production mode is active (`APP_ENV=production`, `VERCEL_ENV=production`, or `NODE_ENV=production` without `APP_ENV=development|test`). Keep unit tests in `src/lib/dev-mode.test.ts` green.
- **Fast integration / perf DB env vars:** Override `TEST_DATABASE_URL` (for `make test-integration`) or `PERF_DATABASE_URL` (for `make perf`) to target another Postgres server. Both create and drop ephemeral databases automatically.
- **Persistent preview terminal:** When launching `make preview` for a human to inspect remotely over Tailscale, run it in a persistent Rex session (`rex new chat-pdf`) so it remains alive across turns.
