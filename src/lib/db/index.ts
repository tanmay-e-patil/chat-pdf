import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../env/server";

type DrizzleDb = ReturnType<typeof drizzleNeon>;

const globalPoolKey = "__chatpdf_pg_pool__";

export function shouldUseNodePostgres(
  databaseUrl: string,
  driverOverride?: string,
): boolean {
  if (driverOverride === "pg") return true;
  if (driverOverride === "neon") return false;
  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "postgres" ||
      host === "db" ||
      host.endsWith(".local")
    );
  } catch {
    return false;
  }
}

function getOrCreatePool(connectionString: string): Pool {
  const g = globalThis as unknown as Record<string, Pool | undefined>;
  if (!g[globalPoolKey]) {
    g[globalPoolKey] = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 15_000,
    });
  }
  return g[globalPoolKey]!;
}

function createDb(): DrizzleDb {
  if (shouldUseNodePostgres(env.DATABASE_URL, env.DB_DRIVER)) {
    const pool = getOrCreatePool(env.DATABASE_URL);
    return drizzleNodePg(pool) as unknown as DrizzleDb;
  }
  const sql = neon(env.DATABASE_URL);
  return drizzleNeon(sql);
}

export const db: DrizzleDb = createDb();

export async function closeDb(): Promise<void> {
  const g = globalThis as unknown as Record<string, Pool | undefined>;
  const pool = g[globalPoolKey];
  if (pool) {
    delete g[globalPoolKey];
    await pool.end();
  }
}
