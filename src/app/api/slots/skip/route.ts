import { guard, readJson } from "@/lib/api";
import { DATE, requireScheduleLocation } from "@/lib/slot-guards";
import { setSlotSkipped } from "@/lib/services/slots";

/** Mark a slot as not needed on one day (skip: true) or needed again (skip: false). */
export const POST = guard(async (req, _ctx, manager) => {
  const b = await readJson<{ scheduleId?: number; slotId?: number; date?: string; skip?: boolean }>(req);
  if (!b.scheduleId || !b.slotId || !b.date || !DATE.test(b.date) || typeof b.skip !== "boolean") {
    return Response.json({ error: "scheduleId, slotId, date and skip (true/false) required" }, { status: 400 });
  }
  await requireScheduleLocation(b.scheduleId, manager);
  await setSlotSkipped(b.scheduleId, b.slotId, b.date, b.skip);
  return Response.json({ ok: true });
});
