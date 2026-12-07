type MetricsState = {
  startedAtMs: number;
  httpRequests: Map<string, number>;
  indexCacheHits: number;
  indexCacheMisses: number;
  localStorageReads: Map<string, number>;
  authLogins: number;
  dbQueryCount: number;
  dbQueryDurationMsSum: number;
  dbQueryDurationMsMax: number;
};

const globalMetricsKey = "__chatpdf_metrics_state__";

function getState(): MetricsState {
  const g = globalThis as unknown as Record<string, MetricsState | undefined>;
  if (!g[globalMetricsKey]) {
    g[globalMetricsKey] = {
      startedAtMs: Date.now(),
      httpRequests: new Map(),
      indexCacheHits: 0,
      indexCacheMisses: 0,
      localStorageReads: new Map(),
      authLogins: 0,
      dbQueryCount: 0,
      dbQueryDurationMsSum: 0,
      dbQueryDurationMsMax: 0,
    };
  }
  return g[globalMetricsKey]!;
}

export function recordHttpRequest(route: string, status: number): void {
  const state = getState();
  const key = `${route}|${status}`;
  state.httpRequests.set(key, (state.httpRequests.get(key) ?? 0) + 1);
}

export function recordIndexCacheHit(): void {
  getState().indexCacheHits += 1;
}

export function recordIndexCacheMiss(): void {
  getState().indexCacheMisses += 1;
}

export function recordLocalStorageRead(status: number): void {
  const state = getState();
  const key = String(status);
  state.localStorageReads.set(key, (state.localStorageReads.get(key) ?? 0) + 1);
}

export function recordAuthLogin(): void {
  getState().authLogins += 1;
}

export function recordDbQueryDurationMs(durationMs: number): void {
  const state = getState();
  state.dbQueryCount += 1;
  state.dbQueryDurationMsSum += durationMs;
  if (durationMs > state.dbQueryDurationMsMax) {
    state.dbQueryDurationMsMax = durationMs;
  }
}

export function getUptimeSeconds(): number {
  return Math.max(0, (Date.now() - getState().startedAtMs) / 1000);
}

export function renderPrometheusMetrics(): string {
  const state = getState();
  const mem = process.memoryUsage();
  const lines: string[] = [
    "# HELP chatpdf_process_uptime_seconds Process uptime in seconds.",
    "# TYPE chatpdf_process_uptime_seconds gauge",
    `chatpdf_process_uptime_seconds ${getUptimeSeconds().toFixed(3)}`,
    "# HELP chatpdf_process_resident_memory_bytes Resident set size in bytes.",
    "# TYPE chatpdf_process_resident_memory_bytes gauge",
    `chatpdf_process_resident_memory_bytes ${mem.rss}`,
    "# HELP chatpdf_process_heap_used_bytes V8 heap used in bytes.",
    "# TYPE chatpdf_process_heap_used_bytes gauge",
    `chatpdf_process_heap_used_bytes ${mem.heapUsed}`,
    "# HELP chatpdf_index_cache_hits_total Local document index cache hits.",
    "# TYPE chatpdf_index_cache_hits_total counter",
    `chatpdf_index_cache_hits_total ${state.indexCacheHits}`,
    "# HELP chatpdf_index_cache_misses_total Local document index cache misses.",
    "# TYPE chatpdf_index_cache_misses_total counter",
    `chatpdf_index_cache_misses_total ${state.indexCacheMisses}`,
    "# HELP chatpdf_auth_logins_total Dev/local auth login successes.",
    "# TYPE chatpdf_auth_logins_total counter",
    `chatpdf_auth_logins_total ${state.authLogins}`,
    "# HELP chatpdf_db_query_duration_ms_count Observed DB query count.",
    "# TYPE chatpdf_db_query_duration_ms_count counter",
    `chatpdf_db_query_duration_ms_count ${state.dbQueryCount}`,
    "# HELP chatpdf_db_query_duration_ms_sum Sum of observed DB query durations in ms.",
    "# TYPE chatpdf_db_query_duration_ms_sum counter",
    `chatpdf_db_query_duration_ms_sum ${state.dbQueryDurationMsSum.toFixed(3)}`,
    "# HELP chatpdf_db_query_duration_ms_max Max observed DB query duration in ms.",
    "# TYPE chatpdf_db_query_duration_ms_max gauge",
    `chatpdf_db_query_duration_ms_max ${state.dbQueryDurationMsMax.toFixed(3)}`,
    "# HELP chatpdf_local_storage_reads_total Local storage asset read responses.",
    "# TYPE chatpdf_local_storage_reads_total counter",
  ];

  if (state.localStorageReads.size === 0) {
    lines.push('chatpdf_local_storage_reads_total{status="200"} 0');
    lines.push('chatpdf_local_storage_reads_total{status="206"} 0');
  } else {
    for (const [status, count] of [
      ...state.localStorageReads.entries(),
    ].sort()) {
      lines.push(
        `chatpdf_local_storage_reads_total{status="${escapeLabel(status)}"} ${count}`,
      );
    }
  }

  lines.push("# HELP chatpdf_http_requests_total Observed API route requests.");
  lines.push("# TYPE chatpdf_http_requests_total counter");
  if (state.httpRequests.size === 0) {
    lines.push(
      'chatpdf_http_requests_total{route="/api/healthz",status="200"} 0',
    );
  } else {
    for (const [key, count] of [...state.httpRequests.entries()].sort()) {
      const [route, status] = key.split("|");
      lines.push(
        `chatpdf_http_requests_total{route="${escapeLabel(route)}",status="${escapeLabel(status)}"} ${count}`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
