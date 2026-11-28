import "server-only";

import { Pool } from "pg";

// Reuse one pool across hot reloads in dev.
const globalForPool = globalThis as unknown as { __pgPool?: Pool };

export function getPool(): Pool {
  if (globalForPool.__pgPool) return globalForPool.__pgPool;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }
  const pool = new Pool({ connectionString, max: 10 });
  pool.on("error", (err) => console.error("pg pool error:", err));
  globalForPool.__pgPool = pool;
  return pool;
}

export async function query<T extends object>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await getPool().query(text, params);
  return res.rows as T[];
}
