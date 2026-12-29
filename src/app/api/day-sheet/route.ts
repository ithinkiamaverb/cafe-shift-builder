import { guard, readJson } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { getDaySheet, saveDaySheet } from "@/lib/day-sheet";
import type { DaySheet } from "@/lib/day-sheet/types";

/** The location's printable day sheet: duty checklist per weekday + back-page lists. */
export const GET = guard(async (req, _ctx, manager) => {
  const locationId = new URL(req.url).searchParams.get("locationId");
  if (!locationId) return Response.json({ error: "locationId required" }, { status: 400 });
  requireLocation(manager, locationId);
  return Response.json(await getDaySheet(locationId));
});

export const PUT = guard(async (req, _ctx, manager) => {
  const body = await readJson<{ locationId?: string; sheet?: DaySheet }>(req);
  if (!body.locationId || !body.sheet) {
    return Response.json({ error: "locationId, sheet required" }, { status: 400 });
  }
  requireLocation(manager, body.locationId);
  const { days, back } = body.sheet;
  const okDays =
    days && Array.from({ length: 7 }, (_, d) => days[String(d)]).every((x) => x && Array.isArray(x.stations));
  if (!okDays || !back || !Array.isArray(back.fridges) || !Array.isArray(back.depositSteps)) {
    return Response.json({ error: "sheet needs all 7 days and the back-page lists" }, { status: 400 });
  }
  await saveDaySheet(body.locationId, body.sheet);
  return Response.json({ ok: true });
});
