import { guard, readJson } from "@/lib/api";
import { DATE, requireScheduleLocation } from "@/lib/slot-guards";
import { fillSlot } from "@/lib/services/slots";
import { by } from "@/lib/shift-history";

/** Put a person in a slot (or empty it with employeeId null). Overlaps are refused (409). */
export const POST = guard(async (req, _ctx, manager) => {
  const b = await readJson<{ scheduleId?: number; slotId?: number; date?: string; employeeId?: string | null; shiftId?: string }>(req);
  if (!b.scheduleId || !b.slotId || !b.date || !DATE.test(b.date) || b.employeeId === undefined) {
    return Response.json({ error: "scheduleId, slotId, date and employeeId (or null) required" }, { status: 400 });
  }
  await requireScheduleLocation(b.scheduleId, manager);
  return Response.json(await fillSlot({ scheduleId: b.scheduleId, slotId: b.slotId, date: b.date, employeeId: b.employeeId, shiftId: b.shiftId, actor: by(manager, "Roles view") }));
});
