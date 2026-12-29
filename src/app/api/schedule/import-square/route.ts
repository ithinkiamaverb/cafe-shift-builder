import { guard, readJson } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { importFromSquare } from "@/lib/services/import-square";
import { weekStartOf } from "@/lib/time";
import { by } from "@/lib/shift-history";

/** Pull shifts built in Square's own scheduler into the app for one location + week. Read-only against Square. */
export const POST = guard(async (req, _ctx, manager) => {
  const body = await readJson<{ locationId?: string; weekStart?: string }>(req);
  if (!body.locationId || !body.weekStart) {
    return Response.json({ error: "locationId and weekStart (YYYY-MM-DD) are required" }, { status: 400 });
  }
  requireLocation(manager, body.locationId);
  const report = await importFromSquare({ locationId: body.locationId, weekStart: weekStartOf(body.weekStart), actor: by(manager, "Pull from Square") });
  return Response.json({ report });
});
