import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireScheduleLocation } from "@/lib/slot-guards";

/**
 * Take a shift out of its slot: clear the link only. Times, person, job, note,
 * status and updatedAt stay as they are, so nothing changes in Square and there
 * is nothing to publish. The shift goes back to "Other shifts" or to whichever
 * slot it fits by time and pay job.
 */
export const POST = guard(async (req, _ctx, manager) => {
  const b = await readJson<{ shiftId?: string }>(req);
  if (!b.shiftId) return Response.json({ error: "shiftId required" }, { status: 400 });
  const db = await getDb();
  const [shift] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, b.shiftId));
  if (!shift) return Response.json({ error: "Shift not found" }, { status: 404 });
  await requireScheduleLocation(shift.scheduleId, manager);
  await db.update(schema.shifts).set({ slotId: null }).where(eq(schema.shifts.id, shift.id));
  return Response.json({ ok: true, shiftId: shift.id });
});
