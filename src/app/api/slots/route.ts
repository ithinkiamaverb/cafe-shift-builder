import { and, asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireAreaLocation, validateSlot } from "@/lib/slot-guards";

/** A work area's weekday + weekend slot pattern. */
export const GET = guard(async (req, _ctx, manager) => {
  const workAreaId = Number(new URL(req.url).searchParams.get("workAreaId"));
  if (!workAreaId) return Response.json({ error: "workAreaId required" }, { status: 400 });
  await requireAreaLocation(workAreaId, manager);
  const db = await getDb();
  const slots = await db
    .select()
    .from(schema.slots)
    .where(and(eq(schema.slots.workAreaId, workAreaId), eq(schema.slots.archived, false)))
    .orderBy(asc(schema.slots.dayType), asc(schema.slots.startTime), asc(schema.slots.sortOrder));
  return Response.json({ slots });
});

export const POST = guard(async (req, _ctx, manager) => {
  const b = await readJson<{
    workAreaId: number;
    dayType: "weekday" | "weekend";
    positionId: number;
    label: string;
    startTime: string;
    endTime: string;
    breakMin?: number;
    squareJobId?: string | null;
    sortOrder?: number;
    daysOfWeek?: number[] | null;
  }>(req);
  if (!b.workAreaId || !b.positionId || !b.label?.trim() || !b.dayType || !b.startTime || !b.endTime) {
    return Response.json({ error: "workAreaId, dayType, positionId, label, startTime, endTime required" }, { status: 400 });
  }
  const bad = validateSlot(b);
  if (bad) return Response.json({ error: bad }, { status: 400 });
  await requireAreaLocation(b.workAreaId, manager);
  const db = await getDb();
  const [slot] = await db
    .insert(schema.slots)
    .values({
      workAreaId: b.workAreaId,
      dayType: b.dayType,
      positionId: b.positionId,
      label: b.label.trim(),
      startTime: b.startTime,
      endTime: b.endTime,
      breakMin: b.breakMin ?? 0,
      squareJobId: b.squareJobId ?? null,
      sortOrder: b.sortOrder ?? 0,
      daysOfWeek: b.daysOfWeek && b.daysOfWeek.length ? b.daysOfWeek : null,
    })
    .returning();
  return Response.json({ slot });
});
