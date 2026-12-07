import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { randomBytes } from "crypto";
import { and, count, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { SEED_IDS, seedDatabase } from "../../scripts/devseed";
import { chats, messages, subscriptions } from "../../src/lib/db/schema";
import {
  DEFAULT_DEV_EMAIL,
  DEFAULT_DEV_PASSWORD,
  DEFAULT_DEV_USER_ID,
  createDevSessionToken,
  verifyDevCredentials,
  verifyDevSessionToken,
} from "../../src/lib/dev-auth";
import { chunkPage } from "../../src/lib/document-index/internal/chunk";
import {
  IndexFailure,
  extractPdfPages,
} from "../../src/lib/document-index/internal/pdf";
import {
  localFetchPassages,
  localListChunkIds,
  localQueryPassages,
  localWriteChunks,
} from "../../src/lib/document-index/internal/local-store";
import { buildLocalGroundedAnswer } from "../../src/lib/local-ai";
import { parseByteRange, readLocalObject } from "../../src/lib/local-storage";
import { citedClaims } from "../../src/lib/document-index/shared";
import { excerptFor } from "../../src/lib/document-index/internal/excerpt";
import { GET as getMetrics } from "../../src/app/api/metrics/route";
import { GET as getDebugProfile } from "../../src/app/api/debug/profile/route";

const BASE_DB_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  "postgresql://chatpdf:chatpdf_dev_password@127.0.0.1:54335/chatpdf_dev";

function replaceDatabaseName(connectionString: string, dbName: string): string {
  const parsed = new URL(connectionString);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

describe("chat-pdf real-Postgres integration suite", () => {
  const suffix = `${Date.now()}_${randomBytes(3).toString("hex")}`;
  const tempDbName = `chatpdf_int_${suffix}`;
  const adminUrl = replaceDatabaseName(BASE_DB_URL, "postgres");
  const testDbUrl = replaceDatabaseName(BASE_DB_URL, tempDbName);

  let adminPool: Pool;
  let testPool: Pool;
  let db: ReturnType<typeof drizzle>;
  let tempStorageDir: string;

  beforeAll(async () => {
    tempStorageDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "chatpdf-int-storage-"),
    );

    process.env.APP_ENV = "test";
    process.env.DEV_AUTH_ENABLED = "1";
    process.env.LOCAL_AI_MODE = "1";
    process.env.LOCAL_STORAGE_DIR = tempStorageDir;

    adminPool = new Pool({ connectionString: adminUrl });
    await adminPool.query(`CREATE DATABASE "${tempDbName}"`);

    testPool = new Pool({ connectionString: testDbUrl });
    db = drizzle(testPool);
  });

  afterAll(async () => {
    if (testPool) {
      await testPool.end();
    }
    if (adminPool) {
      await adminPool
        .query(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`)
        .catch(() => undefined);
      await adminPool.end();
    }
    if (tempStorageDir) {
      await fs.rm(tempStorageDir, { recursive: true, force: true });
    }
  });

  test("devseed migrates and is strictly idempotent across repeated runs", async () => {
    const first = await seedDatabase({
      databaseUrl: testDbUrl,
      storageDir: tempStorageDir,
      quiet: true,
    });
    const second = await seedDatabase({
      databaseUrl: testDbUrl,
      storageDir: tempStorageDir,
      quiet: true,
    });

    expect(first.chatsCount).toBe(5);
    expect(first.messagesCount).toBe(2);
    expect(second.chatsCount).toBe(first.chatsCount);
    expect(second.messagesCount).toBe(first.messagesCount);

    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userId, DEFAULT_DEV_USER_ID));
    expect(sub).toBeDefined();
    expect(sub.stripePriceId).toBe("price_dev_pro_monthly");
    expect(sub.stripeCurrentPeriodEnd!.getTime()).toBeGreaterThan(Date.now());
  });

  test("dev user authentication works with seeded credentials and enforces ownership", async () => {
    const matched = verifyDevCredentials(
      DEFAULT_DEV_EMAIL,
      DEFAULT_DEV_PASSWORD,
    );
    expect(matched?.userId).toBe(DEFAULT_DEV_USER_ID);
    const token = createDevSessionToken(matched!.userId);
    expect(verifyDevSessionToken(token)).toBe(DEFAULT_DEV_USER_ID);

    const [owned] = await db
      .select()
      .from(chats)
      .where(
        and(
          eq(chats.id, SEED_IDS.readyCitedChat),
          eq(chats.userId, DEFAULT_DEV_USER_ID),
        ),
      );
    expect(owned?.pdfName).toBe("q3-product-strategy.pdf");

    const [crossUser] = await db
      .select()
      .from(chats)
      .where(
        and(
          eq(chats.id, SEED_IDS.readyCitedChat),
          eq(chats.userId, "user_attacker_other"),
        ),
      );
    expect(crossUser).toBeUndefined();
  });

  test("seeded PDFs are valid PDF 1.4 binaries, parseable by pdf-parse, and support Range slicing", async () => {
    const primaryKey = `uploads/${DEFAULT_DEV_USER_ID}/seed-q3-product-strategy.pdf`;
    const bytes = await readLocalObject(primaryKey);
    expect(bytes).not.toBeNull();
    expect(bytes!.subarray(0, 8).toString("utf8")).toContain("%PDF-1.4");

    const range = parseByteRange("bytes=0-127", bytes!.byteLength);
    expect(range).toEqual({ start: 0, end: 127 });

    const pdfPath = path.resolve(tempStorageDir, primaryKey);
    const pages = await extractPdfPages(pdfPath);
    expect(pages.length).toBe(3);
    expect(pages[0].text).toContain("Net revenue retention rose 18 percent");
    expect(pages[1].text).toContain("250 milliseconds");

    // Scanned / blank PDF must be rejected with no_text_layer.
    const blankPath = path.resolve(
      tempStorageDir,
      `uploads/${DEFAULT_DEV_USER_ID}/seed-scanned-nda-no-ocr.pdf`,
    );
    let caught: unknown;
    try {
      await extractPdfPages(blankPath);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(IndexFailure);
    expect((caught as IndexFailure).code).toBe("no_text_layer");
  });

  test("local document index writes, queries, and produces grounded citations", async () => {
    const primaryKey = `uploads/${DEFAULT_DEV_USER_ID}/seed-q3-product-strategy.pdf`;
    const pages = await extractPdfPages(
      path.resolve(tempStorageDir, primaryKey),
    );
    const testKey = `uploads/${DEFAULT_DEV_USER_ID}/int-indexed-copy.pdf`;
    await localWriteChunks(
      testKey,
      pages.flatMap(chunkPage),
      1,
      (chunk) =>
        `v1#p${String(chunk.page).padStart(4, "0")}#c${String(chunk.ordinal).padStart(3, "0")}`,
    );

    const listed = await localListChunkIds(testKey, "v1#", 50);
    expect(listed.truncated).toBe(false);
    expect(listed.ids.length).toBeGreaterThanOrEqual(3);

    const fetched = await localFetchPassages(testKey, listed.ids, 1);
    expect(fetched.length).toBe(listed.ids.length);

    const hits = await localQueryPassages(
      testKey,
      "latency SLO milliseconds",
      3,
      1,
    );
    expect(hits.length).toBeGreaterThan(0);

    const systemPrompt = fetched
      .map((p) => `<page number="${p.page}">\n${p.text}\n</page>`)
      .join("\n");
    const answer = buildLocalGroundedAnswer(
      systemPrompt,
      "What is the API latency SLO?",
    );
    const claims = citedClaims(answer);
    expect(claims.size).toBeGreaterThan(0);
    for (const [page, pageClaims] of claims.entries()) {
      const pageText = fetched
        .filter((p) => p.page === page)
        .map((p) => p.text)
        .join("\n");
      expect(excerptFor(pageClaims, pageText)).not.toBeNull();
    }
  });

  test("deleting a chat cascades deletion to its messages", async () => {
    const [inserted] = await db
      .insert(chats)
      .values({
        pdfName: "cascade-check.pdf",
        pdfUrl: "/api/local-storage/uploads/test/cascade.pdf",
        userId: DEFAULT_DEV_USER_ID,
        fileKey: `uploads/${DEFAULT_DEV_USER_ID}/cascade-check.pdf`,
        ingestionStatus: "ready",
        indexVersion: 1,
      })
      .returning();

    await db.insert(messages).values({
      chatId: inserted.id,
      userId: DEFAULT_DEV_USER_ID,
      role: "user",
      content: "Cascade test message",
    });

    await db.delete(chats).where(eq(chats.id, inserted.id));

    const [{ value: remaining }] = await db
      .select({ value: count() })
      .from(messages)
      .where(eq(messages.chatId, inserted.id));
    expect(remaining).toBe(0);

    const ping = await db.execute(sql`SELECT 1 AS ok`);
    expect(ping.rows[0]).toEqual({ ok: 1 });
  });

  test("metrics and dev-only profiler endpoints enforce guards and emit telemetry", async () => {
    const metricsRes = await getMetrics();
    expect(metricsRes.status).toBe(200);
    const metricsText = await metricsRes.text();
    expect(metricsText).toContain("chatpdf_index_cache_hits_total");
    expect(metricsText).toContain("chatpdf_process_uptime_seconds");

    const prevProfiler = process.env.ENABLE_DEV_PROFILER;
    const prevAppEnv = process.env.APP_ENV;
    try {
      process.env.APP_ENV = "production";
      process.env.ENABLE_DEV_PROFILER = "1";
      const prodRes = await getDebugProfile(
        new Request("http://127.0.0.1/api/debug/profile"),
      );
      expect(prodRes.status).toBe(404);

      process.env.APP_ENV = "test";
      process.env.ENABLE_DEV_PROFILER = "1";
      const devRes = await getDebugProfile(
        new Request("http://127.0.0.1/api/debug/profile"),
      );
      expect(devRes.status).toBe(200);
      const body = (await devRes.json()) as {
        pid: number;
        memoryUsage: { rss: number };
      };
      expect(body.pid).toBeGreaterThan(0);
      expect(body.memoryUsage.rss).toBeGreaterThan(0);
    } finally {
      if (prevProfiler === undefined) delete process.env.ENABLE_DEV_PROFILER;
      else process.env.ENABLE_DEV_PROFILER = prevProfiler;
      if (prevAppEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevAppEnv;
    }
  });
});
