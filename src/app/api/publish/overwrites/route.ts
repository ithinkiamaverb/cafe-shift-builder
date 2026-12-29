import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { publishOverwrites } from "@/lib/services/overwrites";

/** What a publish of this schedule will replace or remove of what staff see now. Read-only against Square. */
export const GET = guard(async (req, _ctx, manager) => {
  const scheduleId = Number(new URL(req.url).searchParams.get("scheduleId"));
  if (!scheduleId) return Response.json({ error: "scheduleId required" }, { status: 400 });
  const db = await getDb();
  const [sched] = await db.select().from(schema.schedules).where(eq(schema.schedules.id, scheduleId));
  if (!sched) return Response.json({ error: "Schedule not found" }, { status: 404 });
  requireLocation(manager, sched.locationId);
  return Response.json(await publishOverwrites(scheduleId));
});
