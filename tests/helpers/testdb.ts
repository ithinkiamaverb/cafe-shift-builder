import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";

export async function freshDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });
  (globalThis as unknown as { __schedulingDb?: Promise<unknown> }).__schedulingDb = Promise.resolve(db);
  return db;
}

/** A SquareClient-shaped stand-in: only the methods a test gives it exist. */
export function fakeSquare<T extends object>(methods: T) {
  return { env: "sandbox", ...methods } as never;
}
