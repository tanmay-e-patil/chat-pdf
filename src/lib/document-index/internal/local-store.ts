import "server-only";
import { createHash } from "crypto";
import * as fs from "fs/promises";
import * as path from "path";
import { getLocalStorageDir } from "@/lib/dev-mode";
import { recordIndexCacheHit, recordIndexCacheMiss } from "@/lib/metrics";
import type { Chunk } from "./chunk";

export type LocalPassage = {
  page: number;
  start: number;
  end: number;
  text: string;
  score?: number;
};

type LocalVectorRecord = {
  id: string;
  v: number;
  page: number;
  start: number;
  end: number;
  text: string;
  values: number[];
};

type CachedNamespace = {
  mtimeMs: number;
  records: LocalVectorRecord[];
};

const EMBED_DIM = 64;
const globalCacheKey = "__chatpdf_local_index_cache__";

function getCache(): Map<string, CachedNamespace> {
  const g = globalThis as unknown as Record<
    string,
    Map<string, CachedNamespace> | undefined
  >;
  if (!g[globalCacheKey]) {
    g[globalCacheKey] = new Map();
  }
  return g[globalCacheKey]!;
}

function indexFilePath(fileKey: string): string {
  const baseDir = getLocalStorageDir() ?? ".local-preview/storage";
  const digest = createHash("sha256").update(fileKey).digest("hex");
  return path.resolve(baseDir, ".index", `${digest}.json`);
}

export function localEmbed(text: string): number[] {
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
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

async function readRecords(fileKey: string): Promise<LocalVectorRecord[]> {
  const filePath = indexFilePath(fileKey);
  const cache = getCache();
  let stat: { mtimeMs: number };
  try {
    stat = await fs.stat(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      cache.delete(filePath);
      recordIndexCacheMiss();
      return [];
    }
    throw error;
  }

  const cached = cache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    recordIndexCacheHit();
    return cached.records;
  }

  recordIndexCacheMiss();
  const raw = await fs.readFile(filePath, "utf8");
  const parsed = JSON.parse(raw) as LocalVectorRecord[];
  cache.set(filePath, { mtimeMs: stat.mtimeMs, records: parsed });
  return parsed;
}

async function writeRecords(
  fileKey: string,
  records: LocalVectorRecord[],
): Promise<void> {
  const filePath = indexFilePath(fileKey);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(records), "utf8");
  const stat = await fs.stat(filePath);
  getCache().set(filePath, { mtimeMs: stat.mtimeMs, records });
}

export async function localWriteChunks(
  fileKey: string,
  chunks: Chunk[],
  indexVersion: number,
  vectorIdFn: (chunk: Pick<Chunk, "page" | "ordinal">) => string,
): Promise<void> {
  const existing = await readRecords(fileKey);
  const byId = new Map(existing.map((record) => [record.id, record]));
  for (const chunk of chunks) {
    const id = vectorIdFn(chunk);
    byId.set(id, {
      id,
      v: indexVersion,
      page: chunk.page,
      start: chunk.start,
      end: chunk.end,
      text: chunk.text,
      values: localEmbed(chunk.text),
    });
  }
  const sorted = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  await writeRecords(fileKey, sorted);
}

export async function localPruneOtherVersions(
  fileKey: string,
  idPrefix: string,
): Promise<void> {
  const existing = await readRecords(fileKey);
  const kept = existing.filter((record) => record.id.startsWith(idPrefix));
  if (kept.length !== existing.length) {
    await writeRecords(fileKey, kept);
  }
}

export async function localDeleteNamespace(fileKey: string): Promise<void> {
  const filePath = indexFilePath(fileKey);
  getCache().delete(filePath);
  await fs.rm(filePath, { force: true });
}

export async function localListChunkIds(
  fileKey: string,
  idPrefix: string,
  limit: number,
): Promise<{ ids: string[]; truncated: boolean }> {
  const records = await readRecords(fileKey);
  const ids = records
    .filter((record) => record.id.startsWith(idPrefix))
    .map((record) => record.id)
    .sort();
  return { ids: ids.slice(0, limit), truncated: ids.length > limit };
}

export async function localFetchPassages(
  fileKey: string,
  ids: string[],
  indexVersion: number,
): Promise<LocalPassage[]> {
  const records = await readRecords(fileKey);
  const byId = new Map(records.map((record) => [record.id, record]));
  const out: LocalPassage[] = [];
  for (const id of ids) {
    const record = byId.get(id);
    if (record && record.v === indexVersion) {
      out.push({
        page: record.page,
        start: record.start,
        end: record.end,
        text: record.text,
      });
    }
  }
  return out;
}

export async function localQueryPassages(
  fileKey: string,
  query: string,
  topK: number,
  indexVersion: number,
): Promise<LocalPassage[]> {
  const records = (await readRecords(fileKey)).filter(
    (record) => record.v === indexVersion,
  );
  const queryVec = localEmbed(query);
  return records
    .map((record) => ({
      page: record.page,
      start: record.start,
      end: record.end,
      text: record.text,
      score: Math.max(
        0.25,
        (cosineSimilarity(queryVec, record.values) + 1) / 2,
      ),
    }))
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, topK);
}
