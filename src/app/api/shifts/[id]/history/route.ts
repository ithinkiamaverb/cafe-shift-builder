import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { describeChange, type HistoryEntry } from "@/lib/shift-history";

type Ctx = { params: Promise<{ id: string }> };

/** Every recorded change to one shift, oldest first, in words. */
export const GET = guard<Ctx>(async (_req, ctx, manager) => {
  const { id } = await ctx.params;
  const db = await getDb();
  const rows = await db.select().from(schema.shiftHistory).where(eq(schema.shiftHistory.shiftId, id)).orderBy(asc(schema.shiftHistory.id));
  const scheduleId = rows.find((r) => r.scheduleId != null)?.scheduleId;
  let tz = "America/Denver";
  if (scheduleId != null) {
    const [sched] = await db.select().from(schema.schedules).where(eq(schema.schedules.id, scheduleId));
    if (sched) {
      requireLocation(manager, sched.locationId);
      const [loc] = await db.select().from(schema.locations).where(eq(schema.locations.id, sched.locationId));
      tz = loc?.timezone ?? tz;
    }
  }
  const titles = new Map((await db.select().from(schema.jobs)).map((j) => [j.id, j.title]));
  return Response.json({
    entries: rows.map((r) => ({
      at: r.at,
      actor: r.actor,
      text: describeChange(r as HistoryEntry, tz, (jobId) => titles.get(jobId) ?? jobId),
    })),
  });
});
