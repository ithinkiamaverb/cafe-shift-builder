import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireAreaLocation, validateSlot } from "@/lib/slot-guards";

type Ctx = { params: Promise<{ id: string }> };

async function load(id: number) {
  const db = await getDb();
  const [slot] = await db.select().from(schema.slots).where(eq(schema.slots.id, id));
  if (!slot) throw Response.json({ error: "Not found" }, { status: 404 });
  return slot;
}

export const PATCH = guard<Ctx>(async (req, ctx, manager) => {
  const { id } = await ctx.params;
  const slot = await load(Number(id));
  await requireAreaLocation(slot.workAreaId, manager);
  const body = await readJson<
    Partial<{ dayType: "weekday" | "weekend"; positionId: number; label: string; startTime: string; endTime: string; breakMin: number; squareJobId: string | null; sortOrder: number; daysOfWeek: number[] | null }>
  >(req);
  const bad = validateSlot({
    startTime: body.startTime ?? slot.startTime,
    endTime: body.endTime ?? slot.endTime,
    dayType: body.dayType ?? slot.dayType,
    daysOfWeek: body.daysOfWeek !== undefined ? body.daysOfWeek : slot.daysOfWeek,
  });
  if (bad) return Response.json({ error: bad }, { status: 400 });
  const db = await getDb();
  const [updated] = await db
    .update(schema.slots)
    .set({
      ...body,
      ...(body.label !== undefined && { label: body.label.trim() }),
      ...(body.daysOfWeek !== undefined && { daysOfWeek: body.daysOfWeek && body.daysOfWeek.length ? body.daysOfWeek : null }),
    })
    .where(eq(schema.slots.id, slot.id))
    .returning();
  return Response.json({ slot: updated });
});

/** Archive when any shift points at the slot (history stays readable); otherwise delete. */
export const DELETE = guard<Ctx>(async (_req, ctx, manager) => {
  const { id } = await ctx.params;
  const slot = await load(Number(id));
  await requireAreaLocation(slot.workAreaId, manager);
  const db = await getDb();
  const [used] = await db.select({ id: schema.shifts.id }).from(schema.shifts).where(eq(schema.shifts.slotId, slot.id)).limit(1);
  if (used) await db.update(schema.slots).set({ archived: true }).where(eq(schema.slots.id, slot.id));
  else await db.delete(schema.slots).where(eq(schema.slots.id, slot.id));
  return Response.json({ ok: true, archived: Boolean(used) });
});
