## Project Overview

This project is a web application that allows users to interact with PDF documents using chat-based features. It leverages modern web technologies and integrates with several third-party services for authentication, storage, and AI-powered functionalities.

## Features

- User authentication and authorization
- Upload and manage PDF documents
- Chat with a PDF: answers cite the page they came from, and clicking a citation jumps the viewer there
- Follow-up questions use the conversation so far
- One-click Summary, Risks and Actions for a document
- AI-powered responses with Amazon Bedrock
- Private file storage in AWS S3
- Text-based PDFs only: scanned or image-only PDFs are detected and rejected (no OCR)
- Payment processing with Stripe

## Architecture

```mermaid
flowchart LR
  User[User browser] --> Next[Next.js app / API routes]
  Next --> Clerk[Clerk auth]
  Next --> DB[(Neon Postgres)]
  Next --> Stripe[Stripe checkout + webhooks]

  User -->|presigned upload| S3[(AWS S3 PDF bucket)]
  Next -->|create chat + invoke| Lambda[AWS Lambda ingestion]
  Lambda -->|read PDF| S3
  Lambda -->|embed chunks| BedrockEmbed[Amazon Bedrock embeddings]
  Lambda -->|store vectors| Pinecone[(Pinecone)]
  Lambda -->|mark ready/failed| DB

  User -->|chat message| Next
  Next -->|retrieve context| Pinecone
  Next -->|generate answer| BedrockChat[Amazon Bedrock chat model]
  Next -->|save messages| DB
  Next -->|stream answer| User
```

## Technologies Used

- Next.js
- Clerk (Authentication)
- AWS S3
- Pinecone (Vector database)
- Amazon Bedrock
- Stripe (Payments)
- NeonDB

## Setup Instructions

1. Clone the repository.
2. Install dependencies with `pnpm install`.
3. Configure the environment variables listed below.
4. Create a Pinecone **serverless** index (dimension 1536 for Titan Text Embeddings v1, metric cosine) named after `PINECONE_INDEX_NAME`.
5. Run `pnpm db:migrate` (drizzle-kit) to apply `migrations/`. Applied migrations are tracked in `drizzle.__drizzle_migrations`. Nothing runs migrations automatically, so run it before deploying code that needs a new migration. After changing `src/lib/db/schema.ts`, run `pnpm db:generate` to create the next migration.
6. Run the development server with `pnpm dev`.
7. Open [http://localhost:3000](http://localhost:3000) in your browser.

## Local Testing, Performance & Tailscale Preview

You can run the full stack locally (and preview it remotely over Tailscale) without external AWS, Pinecone, Clerk, or Neon credentials using the isolated Docker Postgres stack and local fixtures:

```bash
# Boot local Postgres (127.0.0.1:54335), seed realistic PDFs, and start preview on 0.0.0.0:3040
make preview

# Or enable Turbopack HMR during active editing
DEV_HMR=1 make preview
```

The preview banner prints your local URL, Tailscale MagicDNS/IP URLs, deterministic dev credentials (`dev@chatpdf.local` / `chatpdf-dev-pass`), seeded workspace link, and observability endpoints (`/healthz`, `/metrics`, `/debug/profile`).

### Common Verification Targets

| Command | Description |
| --- | --- |
| `make test` | Format check, TypeScript typecheck, ESLint, and unit tests. |
| `make test-integration` | Real-Postgres integration tests using an isolated temporary DB (`TEST_DATABASE_URL`). |
| `make test-e2e` | Real headless Chromium Playwright smoke suite (PDF rendering, citation highlighting, chat, upload, mobile viewport). |
| `make bench` | Hot-path microbenchmarks with allocation stats. |
| `make perf` | Isolated-DB end-to-end latency SLO & `/metrics` cache-hit check (`PERF_DATABASE_URL`). |
| `make verify` | Single pre-commit gate (`test` + `build` + Lambda build + bundle budget + `test-integration`), matching CI. |
| `make seed` | Migrate and idempotently seed the local dev DB with all UI states (ready, empty, indexing, retryable failure, non-retryable scanned PDF). |
| `make dev-up` / `make dev-down` | Start/stop `compose.dev.yaml`. |

## Environment Variables

To run this project, you will need to add the following environment variables to your `.env` file:

```plaintext
# Client (Public)
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL=/
NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL=/
NEXT_PUBLIC_S3_BUCKET_NAME=

# Server (Private)
NEXT_BASE_URL=http://localhost:3000
DATABASE_URL=
CLERK_SECRET_KEY=
AWS_REGION=
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
AWS_SESSION_TOKEN=
S3_BUCKET_REGION=
PINECONE_API_KEY=
PINECONE_INDEX_NAME=chat-pdf-aws
BEDROCK_EMBEDDING_MODEL_ID=amazon.titan-embed-text-v1
BEDROCK_CHAT_MODEL_ID=us.amazon.nova-lite-v1:0
AWS_INGESTION_LAMBDA_NAME=
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
```

`S3_BUCKET_REGION` defaults to `AWS_REGION`. Leave `AWS_INGESTION_LAMBDA_NAME` empty in development to index PDFs in-process.

## Indexing and re-indexing

All indexing goes through `src/lib/document-index`. Each chat records the pipeline version that built its index (`chats.index_version`). Chats indexed by an older pipeline show "Upgrading this PDF's index…" and are rebuilt automatically the next time they are opened. When you change extraction, chunking, the embedding model or the vector metadata, bump `INDEX_VERSION` in `src/lib/document-index/internal/store.ts`.

The ingestion Lambda is built with `pnpm build:ingestion-lambda` and deployed with the Terraform in `terraform/`.
