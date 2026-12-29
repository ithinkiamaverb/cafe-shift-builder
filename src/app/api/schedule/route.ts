import { guard } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { getScheduleBundle, getSyncStatus } from "@/lib/services/schedule";
import { weekStartOf } from "@/lib/time";

export const GET = guard(async (req, _ctx, manager) => {
  const url = new URL(req.url);
  const locationId = url.searchParams.get("locationId");
  const workAreaId = Number(url.searchParams.get("workAreaId"));
  const weekStartRaw = url.searchParams.get("weekStart");
  if (!locationId || !workAreaId || !weekStartRaw) {
    return Response.json(
      { error: "locationId, workAreaId, weekStart required" },
      { status: 400 },
    );
  }
  requireLocation(manager, locationId);
  const bundle = await getScheduleBundle(locationId, workAreaId, weekStartOf(weekStartRaw));
  const sync = await getSyncStatus();
  return Response.json({ ...bundle, sync: sync.latest });
});
