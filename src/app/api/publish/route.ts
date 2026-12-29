import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { publishSchedule, type Audience } from "@/lib/square/publish";
import { recomputeWarnings } from "@/lib/services/schedule";
import { summarizeWarnings, type ShiftWarning } from "@/lib/guardrails/engine";

export const POST = guard(async (req, _ctx, manager) => {
  const body = await readJson<{
    scheduleId: number;
    audience?: Audience;
    rangeStart?: string;
    rangeEnd?: string;
  }>(req);
  if (!body.scheduleId) {
    return Response.json({ error: "scheduleId required" }, { status: 400 });
  }
  const db = await getDb();
  const [sched] = await db
    .select()
    .from(schema.schedules)
    .where(eq(schema.schedules.id, body.scheduleId));
  if (!sched) return Response.json({ error: "Schedule not found" }, { status: 404 });
  requireLocation(manager, sched.locationId);

  // fresh warnings right before pushing (pre-publish summary already shown in UI)
  const shifts = await recomputeWarnings(body.scheduleId);
  const summary = summarizeWarnings(
    shifts.map((s) => ({ id: s.id, warnings: s.warnings as ShiftWarning[] })),
  );

  const result = await publishSchedule({
    scheduleId: body.scheduleId,
    audience: body.audience ?? "AFFECTED",
    rangeStart: body.rangeStart,
    rangeEnd: body.rangeEnd,
    manager: { id: manager.id, name: manager.name },
  });

  return Response.json({ result, warningsAtPublish: summary });
});
