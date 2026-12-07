import * as inspector from "node:inspector/promises";
import { NextResponse } from "next/server";
import { isDevProfilerEnabled } from "@/lib/dev-mode";
import { getUptimeSeconds } from "@/lib/metrics";

export const dynamic = "force-dynamic";

const MAX_CPU_SAMPLE_MS = 2000;

async function sampleCpuProfile(durationMs: number) {
  const session = new inspector.Session();
  session.connect();
  try {
    await session.post("Profiler.enable");
    await session.post("Profiler.start");
    await new Promise((resolve) => setTimeout(resolve, durationMs));
    const { profile } = await session.post("Profiler.stop");
    await session.post("Profiler.disable");
    return {
      sampleDurationMs: durationMs,
      nodeCount: profile.nodes.length,
      sampleCount: profile.samples?.length ?? 0,
      topFunctions: profile.nodes
        .filter((node) => (node.hitCount ?? 0) > 0)
        .sort((a, b) => (b.hitCount ?? 0) - (a.hitCount ?? 0))
        .slice(0, 10)
        .map((node) => ({
          functionName: node.callFrame.functionName || "(anonymous)",
          url: node.callFrame.url,
          lineNumber: node.callFrame.lineNumber,
          hitCount: node.hitCount ?? 0,
        })),
    };
  } finally {
    session.disconnect();
  }
}

export async function GET(request: Request) {
  if (!isDevProfilerEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  const cpuMsParam = Number(searchParams.get("cpuMs") ?? "0");
  const cpuMs =
    Number.isFinite(cpuMsParam) && cpuMsParam > 0
      ? Math.min(Math.round(cpuMsParam), MAX_CPU_SAMPLE_MS)
      : 0;

  const cpuProfile = cpuMs > 0 ? await sampleCpuProfile(cpuMs) : null;

  return NextResponse.json(
    {
      nodeVersion: process.version,
      pid: process.pid,
      uptimeSeconds: Number(getUptimeSeconds().toFixed(2)),
      memoryUsage: process.memoryUsage(),
      cpuUsage: process.cpuUsage(),
      cpuProfile,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
