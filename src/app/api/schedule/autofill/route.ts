import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { autofillSchedule } from "@/lib/services/schedule";
import { by } from "@/lib/shift-history";

export const POST = guard(async (req, _ctx, manager) => {
  const body = await readJson<{ scheduleId: number }>(req);
  if (!body.scheduleId) return Response.json({ error: "scheduleId required" }, { status: 400 });
  const db = await getDb();
  const [sched] = await db
    .select()
    .from(schema.schedules)
    .where(eq(schema.schedules.id, body.scheduleId));
  if (!sched) return Response.json({ error: "Schedule not found" }, { status: 404 });
  requireLocation(manager, sched.locationId);
  const result = await autofillSchedule(body.scheduleId, by(manager, "Auto-fill"));
  return Response.json(result);
});
