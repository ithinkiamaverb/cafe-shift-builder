import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { useSquareVersion } from "@/lib/services/import-square";
import { by } from "@/lib/shift-history";

type Ctx = { params: Promise<{ id: string }> };

/** Discard the app's unpublished change to one shift and copy Square's current copy onto it. Read-only against Square. */
export const POST = guard<Ctx>(async (_req, ctx, manager) => {
  const { id } = await ctx.params;
  const db = await getDb();
  const [shift] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, id));
  if (!shift) return Response.json({ error: "Not found" }, { status: 404 });
  const [sched] = await db.select().from(schema.schedules).where(eq(schema.schedules.id, shift.scheduleId));
  requireLocation(manager, sched.locationId);
  return Response.json(await useSquareVersion(id, undefined, by(manager, "Use Square's version")));
});
