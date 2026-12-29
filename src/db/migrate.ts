/**
 * Run SQL migrations from ./drizzle against whichever driver is configured.
 * Usage: npm run db:migrate
 */
import "@/lib/env";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { usePglite } from "./client";

async function main() {
  if (usePglite()) {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const dir =
      process.env.DATABASE_URL?.replace(/^pglite:/, "") || "./data/pglite";
    mkdirSync(dirname(dir), { recursive: true }); // a fresh copy has no ./data yet
    const client = new PGlite(dir);
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await client.close();
    console.log(`Migrations applied (PGlite at ${dir})`);
  } else {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await pool.end();
    console.log("Migrations applied (Postgres)");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
