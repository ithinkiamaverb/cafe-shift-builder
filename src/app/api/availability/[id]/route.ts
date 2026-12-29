import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, requireEmployeeAccess } from "@/lib/api";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = guard<Ctx>(async (_req, ctx, manager) => {
  const { id } = await ctx.params;
  const db = await getDb();
  const [existing] = await db
    .select()
    .from(schema.availability)
    .where(eq(schema.availability.id, Number(id)));
  if (!existing) return Response.json({ error: "Not found" }, { status: 404 });
  await requireEmployeeAccess(manager, existing.employeeId);
  await db.delete(schema.availability).where(eq(schema.availability.id, Number(id)));
  return Response.json({ ok: true });
});
