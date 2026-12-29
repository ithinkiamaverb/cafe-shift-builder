import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { requireLocation } from "@/lib/auth";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = guard<Ctx>(async (_req, ctx, manager) => {
  const { id } = await ctx.params;
  const db = await getDb();
  const [template] = await db
    .select()
    .from(schema.templates)
    .where(eq(schema.templates.id, Number(id)));
  if (!template) return Response.json({ error: "Not found" }, { status: 404 });
  requireLocation(manager, template.locationId);
  await db.delete(schema.templates).where(eq(schema.templates.id, Number(id)));
  return Response.json({ ok: true });
});
