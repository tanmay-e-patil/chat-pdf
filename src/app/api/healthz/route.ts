import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isDevRuntimeAllowed } from "@/lib/dev-mode";
import {
  getUptimeSeconds,
  recordDbQueryDurationMs,
  recordHttpRequest,
} from "@/lib/metrics";

export const dynamic = "force-dynamic";

export async function GET() {
  const started = performance.now();
  try {
    await db.execute(sql`SELECT 1`);
    const dbMs = performance.now() - started;
    recordDbQueryDurationMs(dbMs);
    recordHttpRequest("/api/healthz", 200);
    return NextResponse.json(
      {
        status: "ok",
        db: "ok",
        dbLatencyMs: Number(dbMs.toFixed(2)),
        uptimeSeconds: Number(getUptimeSeconds().toFixed(2)),
        devMode: isDevRuntimeAllowed(),
        timestamp: new Date().toISOString(),
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    console.error("healthz database probe failed", error);
    recordHttpRequest("/api/healthz", 503);
    return NextResponse.json(
      {
        status: "error",
        db: "unreachable",
        timestamp: new Date().toISOString(),
      },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
}
