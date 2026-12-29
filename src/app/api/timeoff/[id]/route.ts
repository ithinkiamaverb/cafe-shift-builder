import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson, requireEmployeeAccess } from "@/lib/api";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = guard<Ctx>(async (req, ctx, manager) => {
  const { id } = await ctx.params;
  const body = await readJson<Partial<{ status: "approved" | "pending" | "declined" }>>(req);
  const db = await getDb();
  const [existing] = await db.select().from(schema.timeOff).where(eq(schema.timeOff.id, Number(id)));
  if (!existing) return Response.json({ error: "Not found" }, { status: 404 });
  await requireEmployeeAccess(manager, existing.employeeId);
  const [entry] = await db
    .update(schema.timeOff)
    .set(body)
    .where(eq(schema.timeOff.id, Number(id)))
    .returning();
  return Response.json({ entry });
});

export const DELETE = guard<Ctx>(async (_req, ctx, manager) => {
  const { id } = await ctx.params;
  const db = await getDb();
  const [existing] = await db.select().from(schema.timeOff).where(eq(schema.timeOff.id, Number(id)));
  if (!existing) return Response.json({ error: "Not found" }, { status: 404 });
  await requireEmployeeAccess(manager, existing.employeeId);
  await db.delete(schema.timeOff).where(eq(schema.timeOff.id, Number(id)));
  return Response.json({ ok: true });
});
