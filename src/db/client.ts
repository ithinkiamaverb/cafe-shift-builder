/**
 * Database client. Two drivers behind one interface:
 *  - Postgres (pg) when DATABASE_URL starts with postgres:// — production / Docker
 *  - PGlite (embedded Postgres) otherwise — zero-install local dev and tests
 */
import * as schema from "./schema";

type Db = ReturnType<typeof import("drizzle-orm/node-postgres").drizzle<typeof schema>>;

const g = globalThis as typeof globalThis & { __schedulingDb?: Promise<Db> };

export function usePglite(): boolean {
  const url = process.env.DATABASE_URL;
  return !url || url.startsWith("pglite:");
}

export function getDb(): Promise<Db> {
  g.__schedulingDb ??= openDb();
  return g.__schedulingDb;
}

async function openDb(): Promise<Db> {
  if (usePglite()) {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const dir =
      process.env.DATABASE_URL?.replace(/^pglite:/, "") || "./data/pglite";
    console.log(`[db] opening PGlite at ${dir} (pid ${process.pid})`);
    const client = new PGlite(dir);
    return drizzle(client, { schema }) as unknown as Db;
  }
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  return drizzle(pool, { schema });
}

export { schema };
