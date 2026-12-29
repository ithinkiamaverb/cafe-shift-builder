import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";

export type SyncKind = "square" | "scrape" | "reconcile" | "pull";

/** An error with its causes, and the database's own words when it has them. */
export function fullError(err: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let e: unknown = err;
  while (e != null && !seen.has(e) && parts.length < 6) {
    seen.add(e);
    if (e instanceof Error) {
      let line = e.message || e.name;
      const pg = e as Error & { code?: string; detail?: string; constraint?: string; table?: string };
      const extra = [
        pg.detail,
        pg.constraint && `constraint ${pg.constraint}`,
        pg.table && `table ${pg.table}`,
        typeof pg.code === "string" && `code ${pg.code}`,
      ].filter(Boolean);
      if (extra.length) line += ` (${extra.join("; ")})`;
      if (!parts.includes(line)) parts.push(line);
      e = (e as Error & { cause?: unknown }).cause;
    } else {
      parts.push(typeof e === "string" ? e : JSON.stringify(e));
      break;
    }
  }
  return parts.join(" ← ") || "unknown error";
}

export async function recordRun<T>(
  kind: SyncKind,
  fn: () => Promise<T>,
  judge?: (result: T) => string | null,
): Promise<T> {
  const db = await getDb();
  const [run] = await db.insert(schema.syncRuns).values({ kind, status: "running" }).returning();
  try {
    const result = await fn();
    const problem = judge ? judge(result) : null;
    if (problem) console.error(`[sync-run] ${kind}: recorded as an error: ${problem}`);
    await db
      .update(schema.syncRuns)
      .set({ status: problem ? "error" : "ok", finishedAt: new Date(), summary: result as never, error: problem })
      .where(eq(schema.syncRuns.id, run.id));
    return result;
  } catch (err) {
    await db
      .update(schema.syncRuns)
      .set({ status: "error", finishedAt: new Date(), error: fullError(err) })
      .where(eq(schema.syncRuns.id, run.id));
    throw err;
  }
}
