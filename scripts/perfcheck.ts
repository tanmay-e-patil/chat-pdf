import { spawn, type ChildProcess } from "child_process";
import { randomBytes } from "crypto";
import * as fs from "fs/promises";
import * as net from "net";
import * as os from "os";
import * as path from "path";
import { Pool } from "pg";
import { seedDatabase } from "./devseed";
import { DEFAULT_DEV_EMAIL, DEFAULT_DEV_PASSWORD } from "../src/lib/dev-auth";

const BASE_DB_URL =
  process.env.PERF_DATABASE_URL ??
  process.env.DATABASE_URL ??
  "postgresql://chatpdf:chatpdf_dev_password@127.0.0.1:54335/chatpdf_dev";

const EXTRA_ROWS = Number(process.env.PERF_EXTRA_ROWS ?? "120");
const CONCURRENCY = Number(process.env.PERF_CONCURRENCY ?? "8");
const REQUESTS_PER_ENDPOINT = Number(process.env.PERF_REQUESTS ?? "40");

function replaceDatabaseName(connectionString: string, dbName: string): string {
  const parsed = new URL(connectionString);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Could not acquire ephemeral port"));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealthz(
  baseUrl: string,
  timeoutMs = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/healthz`);
      if (res.status === 200) return;
    } catch {
      // keep waiting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/healthz`);
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx];
}

type EndpointSpec = {
  name: string;
  p99BudgetMs: number;
  expectedStatus: number;
  requests: number;
  run: () => Promise<Response>;
};

async function runLoad(spec: EndpointSpec) {
  const latencies: number[] = [];
  let errors = 0;
  let next = 0;

  async function worker() {
    while (next < spec.requests) {
      next++;
      const start = performance.now();
      try {
        const res = await spec.run();
        await res.arrayBuffer();
        const elapsed = performance.now() - start;
        if (res.status !== spec.expectedStatus) {
          errors++;
        } else {
          latencies.push(elapsed);
        }
      } catch {
        errors++;
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, spec.requests) }, worker),
  );

  latencies.sort((a, b) => a - b);
  return {
    name: spec.name,
    count: spec.requests,
    errors,
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    p99: percentile(latencies, 99),
    p99BudgetMs: spec.p99BudgetMs,
  };
}

function parseMetricValue(
  metricsText: string,
  metricLinePrefix: string,
): number {
  for (const line of metricsText.split("\n")) {
    if (line.startsWith(metricLinePrefix)) {
      const parts = line.trim().split(/\s+/);
      const val = Number(parts.at(-1));
      if (Number.isFinite(val)) return val;
    }
  }
  return 0;
}

async function main() {
  const root = process.cwd();
  try {
    await fs.access(path.join(root, ".next", "BUILD_ID"));
  } catch {
    console.error("Missing .next production build — run `pnpm build` first.");
    process.exit(1);
  }

  const suffix = `${Date.now()}_${randomBytes(3).toString("hex")}`;
  const perfDbName = `chatpdf_perf_${suffix}`;
  const adminUrl = replaceDatabaseName(BASE_DB_URL, "postgres");
  const perfDbUrl = replaceDatabaseName(BASE_DB_URL, perfDbName);
  const tempStorageDir = await fs.mkdtemp(
    path.join(os.tmpdir(), "chatpdf-perf-storage-"),
  );

  const adminPool = new Pool({ connectionString: adminUrl });
  let serverProc: ChildProcess | null = null;
  let serverLogs = "";
  let exitCode = 0;

  try {
    console.log(`Creating isolated perf database: ${perfDbName}`);
    await adminPool.query(`CREATE DATABASE "${perfDbName}"`);

    const seeded = await seedDatabase({
      databaseUrl: perfDbUrl,
      storageDir: tempStorageDir,
      extra: EXTRA_ROWS,
      quiet: false,
    });

    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const nextBin = path.join(root, "node_modules", ".bin", "next");

    serverProc = spawn(
      nextBin,
      ["start", "-H", "127.0.0.1", "-p", String(port)],
      {
        cwd: root,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          NODE_ENV: "production",
          APP_ENV: "development",
          DATABASE_URL: perfDbUrl,
          DB_DRIVER: "pg",
          NEXT_BASE_URL: baseUrl,
          DEV_AUTH_ENABLED: "1",
          LOCAL_AI_MODE: "1",
          LOCAL_STORAGE_DIR: tempStorageDir,
          ENABLE_DEV_PROFILER: "1",
          NEXT_PUBLIC_S3_BUCKET_NAME:
            process.env.NEXT_PUBLIC_S3_BUCKET_NAME ?? "chat-pdf-local",
          AWS_REGION: process.env.AWS_REGION ?? "us-east-1",
          PINECONE_API_KEY:
            process.env.PINECONE_API_KEY ?? "local-dev-placeholder",
          NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
            process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ??
            "pk_test_local_dev_placeholder",
          NEXT_PUBLIC_CLERK_SIGN_IN_URL: "/sign-in",
          NEXT_PUBLIC_CLERK_SIGN_UP_URL: "/sign-up",
          NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL: "/",
          NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL: "/",
        },
      },
    );

    serverProc.stdout?.on("data", (d) => {
      serverLogs += d.toString();
    });
    serverProc.stderr?.on("data", (d) => {
      serverLogs += d.toString();
    });

    await waitForHealthz(baseUrl);

    // Authenticate with deterministic dev credentials
    const loginRes = await fetch(`${baseUrl}/api/dev-auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: DEFAULT_DEV_EMAIL,
        password: DEFAULT_DEV_PASSWORD,
      }),
    });
    if (loginRes.status !== 200) {
      throw new Error(`Dev auth login failed with HTTP ${loginRes.status}`);
    }
    const setCookie = loginRes.headers.get("set-cookie");
    if (!setCookie) {
      throw new Error("Missing Set-Cookie header from /api/dev-auth");
    }
    const cookieHeader = setCookie.split(";")[0];

    const presignRes = await fetch(
      `${baseUrl}/api/s3/presign/get?file_key=${encodeURIComponent(seeded.primaryFileKey)}`,
      { headers: { Cookie: cookieHeader } },
    );
    if (presignRes.status !== 200) {
      throw new Error(`Presign get failed with HTTP ${presignRes.status}`);
    }
    const { presignedUrl } = (await presignRes.json()) as {
      presignedUrl: string;
    };
    const assetUrl = presignedUrl.startsWith("http")
      ? presignedUrl
      : `${baseUrl}${presignedUrl}`;

    // Warm caches + DB connection pool concurrently before measuring steady-state SLOs
    await Promise.all(
      Array.from({ length: CONCURRENCY }, () =>
        fetch(`${baseUrl}/api/healthz`),
      ),
    );
    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/chat/${seeded.primaryChatId}`, {
        headers: { Cookie: cookieHeader },
      });
      await fetch(assetUrl, { headers: { Cookie: cookieHeader } });
      const warmAi = await fetch(`${baseUrl}/api/ai`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieHeader,
        },
        body: JSON.stringify({
          chatId: seeded.primaryChatId,
          text: "What is our API latency SLO?",
        }),
      });
      await warmAi.arrayBuffer();
    }

    const specs: EndpointSpec[] = [
      {
        name: "GET /api/healthz",
        expectedStatus: 200,
        p99BudgetMs: 150,
        requests: REQUESTS_PER_ENDPOINT,
        run: () => fetch(`${baseUrl}/api/healthz`),
      },
      {
        name: "GET /api/chat/[chatId]",
        expectedStatus: 200,
        p99BudgetMs: 180,
        requests: REQUESTS_PER_ENDPOINT,
        run: () =>
          fetch(`${baseUrl}/api/chat/${seeded.primaryChatId}`, {
            headers: { Cookie: cookieHeader },
          }),
      },
      {
        name: "GET /api/chat/[chatId]/messages",
        expectedStatus: 200,
        p99BudgetMs: 180,
        requests: REQUESTS_PER_ENDPOINT,
        run: () =>
          fetch(`${baseUrl}/api/chat/${seeded.primaryChatId}/messages`, {
            headers: { Cookie: cookieHeader },
          }),
      },
      {
        name: "GET /api/s3/presign/get",
        expectedStatus: 200,
        p99BudgetMs: 180,
        requests: REQUESTS_PER_ENDPOINT,
        run: () =>
          fetch(
            `${baseUrl}/api/s3/presign/get?file_key=${encodeURIComponent(seeded.primaryFileKey)}`,
            { headers: { Cookie: cookieHeader } },
          ),
      },
      {
        name: "GET /api/local-storage (200 full PDF)",
        expectedStatus: 200,
        p99BudgetMs: 180,
        requests: REQUESTS_PER_ENDPOINT,
        run: () => fetch(assetUrl, { headers: { Cookie: cookieHeader } }),
      },
      {
        name: "GET /api/local-storage (206 Range PDF)",
        expectedStatus: 206,
        p99BudgetMs: 180,
        requests: REQUESTS_PER_ENDPOINT,
        run: () =>
          fetch(assetUrl, {
            headers: { Cookie: cookieHeader, Range: "bytes=0-511" },
          }),
      },
      {
        name: "POST /api/ai (grounded stream)",
        expectedStatus: 200,
        p99BudgetMs: 800,
        requests: 12,
        run: () =>
          fetch(`${baseUrl}/api/ai`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: cookieHeader,
            },
            body: JSON.stringify({
              chatId: seeded.primaryChatId,
              text: "Summarize Q3 retention and latency targets.",
            }),
          }),
      },
    ];

    console.log(
      `\nRunning perfcheck against ${seeded.chatsCount} seeded chats (concurrency=${CONCURRENCY})...\n`,
    );
    const results = [];
    for (const spec of specs) {
      results.push(await runLoad(spec));
    }

    const metricsRes = await fetch(`${baseUrl}/api/metrics`);
    const metricsText = await metricsRes.text();
    const indexCacheHits = parseMetricValue(
      metricsText,
      "chatpdf_index_cache_hits_total ",
    );
    const rangeReads206 = parseMetricValue(
      metricsText,
      'chatpdf_local_storage_reads_total{status="206"} ',
    );

    console.log(
      [
        "Endpoint".padEnd(40),
        "Req".padStart(5),
        "Err".padStart(5),
        "p50 ms".padStart(9),
        "p95 ms".padStart(9),
        "p99 ms".padStart(9),
        "Budget".padStart(9),
        "Status".padStart(8),
      ].join(" "),
    );
    console.log("-".repeat(102));

    let failed = false;
    for (const row of results) {
      const pass = row.errors === 0 && row.p99 <= row.p99BudgetMs;
      if (!pass) failed = true;
      console.log(
        [
          row.name.padEnd(40),
          String(row.count).padStart(5),
          String(row.errors).padStart(5),
          row.p50.toFixed(1).padStart(9),
          row.p95.toFixed(1).padStart(9),
          row.p99.toFixed(1).padStart(9),
          `${row.p99BudgetMs}ms`.padStart(9),
          (pass ? "PASS" : "FAIL").padStart(8),
        ].join(" "),
      );
    }

    console.log(
      `\nMetrics assertions: index_cache_hits=${indexCacheHits}, local_storage_206_reads=${rangeReads206}`,
    );
    if (indexCacheHits <= 0) {
      console.error("FAIL: expected chatpdf_index_cache_hits_total > 0");
      failed = true;
    }
    if (rangeReads206 < REQUESTS_PER_ENDPOINT) {
      console.error(
        `FAIL: expected local_storage_reads_total{status="206"} >= ${REQUESTS_PER_ENDPOINT}`,
      );
      failed = true;
    }

    if (failed) {
      console.error("\nServer logs:\n", serverLogs);
      exitCode = 1;
    } else {
      console.log("\nAll perfcheck SLO budgets and cache metrics PASSED.");
    }
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 300));
    }
    await adminPool
      .query(`DROP DATABASE IF EXISTS "${perfDbName}" WITH (FORCE)`)
      .catch((err) => console.error("Failed to drop perf DB:", err));
    await adminPool.end();
    await fs.rm(tempStorageDir, { recursive: true, force: true });
    console.log(`Cleaned up isolated perf database: ${perfDbName}`);
  }
  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}

main().catch((error) => {
  console.error("perfcheck failed:", error);
  process.exit(1);
});
