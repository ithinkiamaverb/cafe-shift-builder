import { guard } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { coverageFor } from "@/lib/services/coverage";
import { weekDates, weekStartOf } from "@/lib/time";

/** Availability page: who could work each day of a week, per work area, at one location. */
export const GET = guard(async (req, _ctx, manager) => {
  const url = new URL(req.url);
  const locationId = url.searchParams.get("locationId");
  const weekStartParam = url.searchParams.get("weekStart");
  if (!locationId || !weekStartParam) {
    return Response.json({ error: "locationId and weekStart (YYYY-MM-DD) are required" }, { status: 400 });
  }
  requireLocation(manager, locationId);
  const weekStart = weekStartOf(weekStartParam);
  const dates = weekDates(weekStart);
  return Response.json({ weekStart, dates, ...(await coverageFor(locationId, dates)) });
});
