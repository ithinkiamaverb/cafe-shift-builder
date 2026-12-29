import { guard, readJson } from "@/lib/api";
import { requireScheduleLocation } from "@/lib/slot-guards";
import { generateFromPattern } from "@/lib/services/slots";
import { by } from "@/lib/shift-history";

/** Create open shifts for every unfilled slot this week (safe to repeat). */
export const POST = guard(async (req, _ctx, manager) => {
  const b = await readJson<{ scheduleId?: number }>(req);
  if (!b.scheduleId) return Response.json({ error: "scheduleId required" }, { status: 400 });
  await requireScheduleLocation(b.scheduleId, manager);
  return Response.json(await generateFromPattern(b.scheduleId, by(manager, "Generate from pattern")));
});
