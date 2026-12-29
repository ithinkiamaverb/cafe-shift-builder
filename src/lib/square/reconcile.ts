import { and, gte, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { SquareClient } from "./client";
import { recordRun } from "@/lib/sync-run";

export interface DriftReport {
  checked: number;
  missingInSquare: string[]; // local shift ids whose Square shift vanished
  versionDrift: string[]; // local shift ids where Square version moved ahead
}

export async function runReconcile(client?: SquareClient): Promise<DriftReport> {
  const square = client ?? new SquareClient();
  return recordRun("reconcile", () => doReconcile(square));
}

async function doReconcile(square: SquareClient): Promise<DriftReport> {
  const db = await getDb();
  const now = new Date();

  // All local published shifts from now forward
  const local = await db
    .select()
    .from(schema.shifts)
    .where(and(isNotNull(schema.shifts.squareShiftId), gte(schema.shifts.endAt, now)));

  const report: DriftReport = { checked: local.length, missingInSquare: [], versionDrift: [] };
  if (local.length === 0) return report;

  const locations = await db.select().from(schema.locations);
  const remote = await square.searchScheduledShifts({
    locationIds: locations.map((l) => l.id),
    startAtMin: now.toISOString(),
    startAtMax: new Date(now.getTime() + 60 * 24 * 3600 * 1000).toISOString(),
  });
  const remoteById = new Map(remote.map((r) => [r.id!, r]));

  for (const s of local) {
    // shifts starting beyond our search window can't be judged — skip
    if (s.startAt.getTime() > now.getTime() + 60 * 24 * 3600 * 1000) continue;
    const r = remoteById.get(s.squareShiftId!);
    if (!r) {
      if (s.startAt > now) report.missingInSquare.push(s.id);
      continue;
    }
    if (r.version !== undefined && s.squareVersion !== null && r.version > s.squareVersion) {
      report.versionDrift.push(s.id);
    }
  }
  return report;
}
