import { guard } from "@/lib/api";
import { DATE, requireScheduleLocation } from "@/lib/slot-guards";
import { slotCandidates } from "@/lib/services/slots";

/** Ranked people for one slot on one day: only those with the position skill; blocked ones last. */
export const GET = guard(async (req, _ctx, manager) => {
  const q = new URL(req.url).searchParams;
  const scheduleId = Number(q.get("scheduleId"));
  const slotId = Number(q.get("slotId"));
  const date = q.get("date") ?? "";
  if (!scheduleId || !slotId || !DATE.test(date)) {
    return Response.json({ error: "scheduleId, slotId and date (YYYY-MM-DD) required" }, { status: 400 });
  }
  await requireScheduleLocation(scheduleId, manager);
  return Response.json({ candidates: await slotCandidates(scheduleId, slotId, date) });
});
