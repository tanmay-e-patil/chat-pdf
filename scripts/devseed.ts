import * as fs from "fs/promises";
import * as path from "path";
import { createHash } from "crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { count, eq } from "drizzle-orm";
import { Pool } from "pg";
import { chats, messages, subscriptions } from "../src/lib/db/schema";
import {
  DEFAULT_DEV_EMAIL,
  DEFAULT_DEV_PASSWORD,
  DEFAULT_DEV_USER_ID,
} from "../src/lib/dev-auth";
import { chunkPage } from "../src/lib/document-index/internal/chunk";
import type { Citation } from "../src/lib/document-index/shared";
import {
  createBlankPdfBuffer,
  createTextPdfBuffer,
  type PdfPageSpec,
} from "./fixtures/pdf-fixture";

const INDEX_VERSION = 1;
const ID_PREFIX = `v${INDEX_VERSION}#`;
const EMBED_DIM = 64;

export const SEED_IDS = {
  readyCitedChat: "11111111-1111-4111-8111-111111111101",
  readyEmptyChat: "11111111-1111-4111-8111-111111111102",
  processingChat: "11111111-1111-4111-8111-111111111103",
  failedRetryableChat: "11111111-1111-4111-8111-111111111104",
  failedNoTextChat: "11111111-1111-4111-8111-111111111105",
  msgUser1: "22222222-2222-4222-8222-222222222201",
  msgAssistant1: "22222222-2222-4222-8222-222222222202",
} as const;

export type SeedOptions = {
  databaseUrl: string;
  storageDir: string;
  userId?: string;
  extra?: number;
  quiet?: boolean;
};

export type SeedResult = {
  userId: string;
  email: string;
  password: string;
  chatsCount: number;
  messagesCount: number;
  primaryChatId: string;
  primaryFileKey: string;
};

type SeedChatSpec = {
  id: string;
  pdfName: string;
  fileKey: string;
  ingestionStatus: "processing" | "ready" | "failed";
  ingestionError: string | null;
  ingestionStartedAt: Date | null;
  indexVersion: number;
  pages: PdfPageSpec[] | null;
  writeIndex: boolean;
  createdAt: Date;
};

function deterministicUuid(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function localEmbed(text: string): number[] {
  const vec = new Array<number>(EMBED_DIM).fill(0);
  const words = text.toLowerCase().match(/\p{L}[\p{L}\p{N}_]{1,}/gu) ?? [];
  for (const word of words) {
    let hash = 2166136261;
    for (let i = 0; i < word.length; i++) {
      hash ^= word.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const bucket = Math.abs(hash) % EMBED_DIM;
    const sign = (hash & 1) === 0 ? 1 : -1;
    vec[bucket] += sign;
  }
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  return norm === 0 ? vec : vec.map((v) => v / norm);
}

function pagesToPlainText(
  pages: PdfPageSpec[],
): { page: number; text: string }[] {
  return pages.map((spec, idx) => ({
    page: idx + 1,
    text: [spec.heading, ...spec.paragraphs].filter(Boolean).join("\n\n"),
  }));
}

async function writeLocalAssetAndIndex(
  storageDir: string,
  fileKey: string,
  pdfBytes: Buffer,
  pages: PdfPageSpec[] | null,
  writeIndex: boolean,
): Promise<void> {
  const objectPath = path.resolve(storageDir, fileKey);
  await fs.mkdir(path.dirname(objectPath), { recursive: true });
  await fs.writeFile(objectPath, pdfBytes);

  if (writeIndex && pages) {
    const plainPages = pagesToPlainText(pages);
    const chunks = plainPages.flatMap((page) => chunkPage(page));
    const records = chunks.map((chunk) => ({
      id: `${ID_PREFIX}p${String(chunk.page).padStart(4, "0")}#c${String(chunk.ordinal).padStart(3, "0")}`,
      v: INDEX_VERSION,
      page: chunk.page,
      start: chunk.start,
      end: chunk.end,
      text: chunk.text,
      values: localEmbed(chunk.text),
    }));
    const digest = createHash("sha256").update(fileKey).digest("hex");
    const indexPath = path.resolve(storageDir, ".index", `${digest}.json`);
    await fs.mkdir(path.dirname(indexPath), { recursive: true });
    await fs.writeFile(indexPath, JSON.stringify(records), "utf8");
  }
}

function buildCoreSpecs(userId: string): SeedChatSpec[] {
  const baseTime = new Date("2026-11-15T10:00:00.000Z").getTime();

  return [
    {
      id: SEED_IDS.readyCitedChat,
      pdfName: "q3-product-strategy.pdf",
      fileKey: `uploads/${userId}/seed-q3-product-strategy.pdf`,
      ingestionStatus: "ready",
      ingestionError: null,
      ingestionStartedAt: new Date(baseTime),
      indexVersion: INDEX_VERSION,
      writeIndex: true,
      createdAt: new Date(baseTime),
      pages: [
        {
          heading: "Q3 Product Strategy & Growth Review",
          paragraphs: [
            "Net revenue retention rose 18 percent in Q3 after automated citation workflows shipped to enterprise workspaces.",
            "Self-serve onboarding activation improved by 31 percent following the streamlined single-screen PDF intake redesign.",
            "Customer teams cited page-level verification and instant jump-to-excerpt highlighting as the top reasons for upgrading to Pro.",
          ],
        },
        {
          heading: "Reliability, Latency SLOs, and Risk Register",
          paragraphs: [
            "Production API p99 latency must remain below 250 milliseconds for document reads and below 400 milliseconds for presigned PDF streaming.",
            "Primary operational risk: scanned PDFs without selectable text layers fail ingestion until optional OCR is introduced in Q4.",
            "Secondary risk: bursty uploads from large enterprise accounts require bounded concurrency during embedding batches.",
          ],
        },
        {
          heading: "Q4 Action Items and Ownership",
          paragraphs: [
            "Action item 1: Platform engineering will ship automated bundle budget checks and isolated database perf verification by December 15.",
            "Action item 2: Security team will complete annual presigned URL expiration audit and S3 bucket policy review before January 10.",
          ],
        },
      ],
    },
    {
      id: SEED_IDS.readyEmptyChat,
      pdfName: "security-architecture-review.pdf",
      fileKey: `uploads/${userId}/seed-security-architecture-review.pdf`,
      ingestionStatus: "ready",
      ingestionError: null,
      ingestionStartedAt: new Date(baseTime + 60_000),
      indexVersion: INDEX_VERSION,
      writeIndex: true,
      createdAt: new Date(baseTime + 60_000),
      pages: [
        {
          heading: "Security Architecture Review",
          paragraphs: [
            "All PDF uploads are scoped strictly under user-owned object prefixes and verified against database ownership before issuing presigned URLs.",
            "Local development features including dev authentication, local storage, and runtime profiling are hard-disabled whenever production mode is active.",
          ],
        },
        {
          heading: "Compliance Controls and Audit Trail",
          paragraphs: [
            "Database foreign keys cascade message deletions when a parent chat is removed so orphaned user data cannot linger.",
            "Stripe webhook handlers verify HMAC signatures before mutating subscription entitlements.",
          ],
        },
      ],
    },
    {
      id: SEED_IDS.processingChat,
      pdfName: "annual-compliance-audit.pdf",
      fileKey: `uploads/${userId}/seed-annual-compliance-audit.pdf`,
      ingestionStatus: "processing",
      ingestionError: null,
      ingestionStartedAt: new Date(),
      indexVersion: 0,
      writeIndex: false,
      createdAt: new Date(baseTime + 120_000),
      pages: [
        {
          heading: "Annual Compliance Audit Draft",
          paragraphs: [
            "This draft document is currently queued in the indexing pipeline for UI preview testing.",
          ],
        },
      ],
    },
    {
      id: SEED_IDS.failedRetryableChat,
      pdfName: "quarterly-metrics-export.pdf",
      fileKey: `uploads/${userId}/seed-quarterly-metrics-export.pdf`,
      ingestionStatus: "failed",
      ingestionError: "embedding_failed",
      ingestionStartedAt: new Date(baseTime + 180_000),
      indexVersion: 0,
      writeIndex: false,
      createdAt: new Date(baseTime + 180_000),
      pages: [
        {
          heading: "Quarterly Metrics Export",
          paragraphs: [
            "This valid PDF starts in a retryable failed state so developers can preview and test the Try Again recovery workflow.",
            "Weekly active workspaces grew 24 percent quarter over quarter with 99.95 percent API availability.",
          ],
        },
      ],
    },
    {
      id: SEED_IDS.failedNoTextChat,
      pdfName: "scanned-nda-no-ocr.pdf",
      fileKey: `uploads/${userId}/seed-scanned-nda-no-ocr.pdf`,
      ingestionStatus: "failed",
      ingestionError: "no_text_layer",
      ingestionStartedAt: new Date(baseTime + 240_000),
      indexVersion: 0,
      writeIndex: false,
      createdAt: new Date(baseTime + 240_000),
      pages: null,
    },
  ];
}

export async function seedDatabase(options: SeedOptions): Promise<SeedResult> {
  const userId = options.userId ?? DEFAULT_DEV_USER_ID;
  const extra = Math.max(0, options.extra ?? 0);
  const pool = new Pool({ connectionString: options.databaseUrl });
  const db = drizzle(pool);

  try {
    await migrate(db, {
      migrationsFolder: path.resolve(process.cwd(), "migrations"),
    });

    // Upsert Pro subscription so the dev user can test multi-PDF uploads immediately.
    const oneYearFromNow = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    await db
      .insert(subscriptions)
      .values({
        userId,
        stripeCustomerId: `cus_dev_${userId}`,
        stripeSubscriptionId: `sub_dev_${userId}`,
        stripePriceId: "price_dev_pro_monthly",
        stripeCurrentPeriodEnd: oneYearFromNow,
      })
      .onConflictDoUpdate({
        target: subscriptions.userId,
        set: {
          stripePriceId: "price_dev_pro_monthly",
          stripeCurrentPeriodEnd: oneYearFromNow,
        },
      });

    const coreSpecs = buildCoreSpecs(userId);
    for (const spec of coreSpecs) {
      const pdfBytes = spec.pages
        ? createTextPdfBuffer(spec.pages)
        : createBlankPdfBuffer();
      await writeLocalAssetAndIndex(
        options.storageDir,
        spec.fileKey,
        pdfBytes,
        spec.pages,
        spec.writeIndex,
      );

      await db
        .insert(chats)
        .values({
          id: spec.id,
          pdfName: spec.pdfName,
          pdfUrl: `/api/local-storage/${spec.fileKey}`,
          userId,
          fileKey: spec.fileKey,
          ingestionStatus: spec.ingestionStatus,
          ingestionError: spec.ingestionError,
          ingestionStartedAt: spec.ingestionStartedAt,
          indexVersion: spec.indexVersion,
          createdAt: spec.createdAt,
        })
        .onConflictDoUpdate({
          target: chats.id,
          set: {
            pdfName: spec.pdfName,
            pdfUrl: `/api/local-storage/${spec.fileKey}`,
            fileKey: spec.fileKey,
            ingestionStatus: spec.ingestionStatus,
            ingestionError: spec.ingestionError,
            ingestionStartedAt: spec.ingestionStartedAt,
            indexVersion: spec.indexVersion,
          },
        });
    }

    const seededCitations: Citation[] = [
      {
        page: 1,
        excerpt:
          "Net revenue retention rose 18 percent in Q3 after automated citation workflows shipped to enterprise workspaces.",
      },
      {
        page: 2,
        excerpt:
          "Production API p99 latency must remain below 250 milliseconds for document reads and below 400 milliseconds for presigned PDF streaming.",
      },
    ];

    await db
      .insert(messages)
      .values([
        {
          id: SEED_IDS.msgUser1,
          chatId: SEED_IDS.readyCitedChat,
          userId,
          role: "user",
          content: "What drove Q3 retention and what is our API latency SLO?",
          citations: [],
          createdAt: new Date("2026-11-15T10:05:00.000Z"),
        },
        {
          id: SEED_IDS.msgAssistant1,
          chatId: SEED_IDS.readyCitedChat,
          userId,
          role: "assistant",
          content:
            "Net revenue retention rose 18 percent in Q3 after automated citation workflows shipped to enterprise workspaces [p. 1]. Production API p99 latency must remain below 250 milliseconds for document reads and below 400 milliseconds for presigned PDF streaming [p. 2].",
          citations: seededCitations,
          createdAt: new Date("2026-11-15T10:05:02.000Z"),
        },
      ])
      .onConflictDoNothing({ target: messages.id });

    // Optional synthetic bulk chats for performance/load testing (never run on shared dev DB).
    if (extra > 0) {
      const samplePages: PdfPageSpec[] = [
        {
          heading: "Synthetic Benchmark Document",
          paragraphs: [
            "This synthetic report measures database pagination, presigned URL generation, and local PDF range streaming under concurrent load.",
            "Caching indexed passages reduces repeated filesystem reads and keeps p99 latencies predictable.",
          ],
        },
      ];
      const samplePdf = createTextPdfBuffer(samplePages);

      for (let i = 1; i <= extra; i++) {
        const padded = String(i).padStart(4, "0");
        const id = deterministicUuid(`chatpdf-extra-${userId}-${padded}`);
        const pdfName = `extra-report-${padded}.pdf`;
        const fileKey = `uploads/${userId}/extra-report-${padded}.pdf`;
        await writeLocalAssetAndIndex(
          options.storageDir,
          fileKey,
          samplePdf,
          samplePages,
          true,
        );
        await db
          .insert(chats)
          .values({
            id,
            pdfName,
            pdfUrl: `/api/local-storage/${fileKey}`,
            userId,
            fileKey,
            ingestionStatus: "ready",
            ingestionError: null,
            ingestionStartedAt: new Date(),
            indexVersion: INDEX_VERSION,
          })
          .onConflictDoNothing({ target: chats.id });
      }
    }

    const [{ value: chatsCount }] = await db
      .select({ value: count() })
      .from(chats)
      .where(eq(chats.userId, userId));
    const [{ value: messagesCount }] = await db
      .select({ value: count() })
      .from(messages)
      .where(eq(messages.userId, userId));

    const result: SeedResult = {
      userId,
      email: process.env.DEV_AUTH_EMAIL ?? DEFAULT_DEV_EMAIL,
      password: process.env.DEV_AUTH_PASSWORD ?? DEFAULT_DEV_PASSWORD,
      chatsCount,
      messagesCount,
      primaryChatId: SEED_IDS.readyCitedChat,
      primaryFileKey: `uploads/${userId}/seed-q3-product-strategy.pdf`,
    };

    if (!options.quiet) {
      console.log(
        `Seeded chat-pdf dev DB: ${result.chatsCount} chats, ${result.messagesCount} messages (user=${result.userId}, storage=${path.resolve(options.storageDir)})`,
      );
    }
    return result;
  } finally {
    await pool.end();
  }
}

function parseExtraArg(argv: string[]): number {
  const idx = argv.indexOf("--extra");
  if (idx === -1) return 0;
  const val = Number(argv[idx + 1]);
  if (!Number.isInteger(val) || val < 0) {
    throw new Error(`Invalid --extra value: ${argv[idx + 1]}`);
  }
  return val;
}

if (
  typeof process !== "undefined" &&
  process.argv[1] &&
  path.basename(process.argv[1]).startsWith("devseed")
) {
  const databaseUrl =
    process.env.DATABASE_URL ??
    "postgresql://chatpdf:chatpdf_dev_password@127.0.0.1:54335/chatpdf_dev";
  const storageDir = process.env.LOCAL_STORAGE_DIR ?? ".local-preview/storage";
  const extra = parseExtraArg(process.argv.slice(2));

  seedDatabase({ databaseUrl, storageDir, extra }).catch((error) => {
    console.error("devseed failed:", error);
    process.exit(1);
  });
}
