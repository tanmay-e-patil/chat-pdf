import * as fs from "fs/promises";
import * as path from "path";
import { getLocalStorageDir, type EnvMap } from "./dev-mode";

export function isLocalStorageEnabled(envMap: EnvMap = process.env): boolean {
  return getLocalStorageDir(envMap) !== null;
}

export function resolveLocalObjectPath(
  fileKey: string,
  envMap: EnvMap = process.env,
): string {
  const dir = getLocalStorageDir(envMap);
  if (!dir) {
    throw new Error("Local storage is not enabled");
  }
  const root = path.resolve(dir);
  const normalizedKey = fileKey.replace(/^\/+/, "");
  if (!normalizedKey || normalizedKey.includes("\0")) {
    throw new Error("Invalid file key");
  }
  const fullPath = path.resolve(root, normalizedKey);
  if (fullPath !== root && !fullPath.startsWith(`${root}${path.sep}`)) {
    throw new Error("Path traversal rejected");
  }
  return fullPath;
}

export function getLocalObjectUrl(fileKey: string): string {
  const encoded = fileKey
    .replace(/^\/+/, "")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/api/local-storage/${encoded}`;
}

export async function writeLocalObject(
  fileKey: string,
  bytes: Uint8Array,
  envMap: EnvMap = process.env,
): Promise<string> {
  const fullPath = resolveLocalObjectPath(fileKey, envMap);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, bytes);
  return fullPath;
}

export async function readLocalObject(
  fileKey: string,
  envMap: EnvMap = process.env,
): Promise<Buffer | null> {
  const fullPath = resolveLocalObjectPath(fileKey, envMap);
  try {
    return await fs.readFile(fullPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

export async function deleteLocalObject(
  fileKey: string,
  envMap: EnvMap = process.env,
): Promise<void> {
  const fullPath = resolveLocalObjectPath(fileKey, envMap);
  await fs.rm(fullPath, { force: true });
}

export type ByteRange = { start: number; end: number };

export function parseByteRange(
  header: string | null,
  totalLength: number,
): ByteRange | "invalid" | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed.startsWith("bytes=")) return "invalid";
  const spec = trimmed.slice("bytes=".length).split(",")[0]?.trim();
  if (!spec) return "invalid";
  const dash = spec.indexOf("-");
  if (dash === -1) return "invalid";

  const startStr = spec.slice(0, dash).trim();
  const endStr = spec.slice(dash + 1).trim();

  if (totalLength <= 0) return "invalid";

  if (startStr === "") {
    const suffix = Number(endStr);
    if (!Number.isInteger(suffix) || suffix <= 0) return "invalid";
    const start = Math.max(0, totalLength - suffix);
    return { start, end: totalLength - 1 };
  }

  const start = Number(startStr);
  if (!Number.isInteger(start) || start < 0 || start >= totalLength) {
    return "invalid";
  }
  const end =
    endStr === "" ? totalLength - 1 : Math.min(Number(endStr), totalLength - 1);
  if (!Number.isInteger(end) || end < start) return "invalid";
  return { start, end };
}
