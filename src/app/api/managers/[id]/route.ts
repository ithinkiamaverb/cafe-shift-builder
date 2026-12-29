import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = guard<Ctx>(async (_req, ctx, manager) => {
  requireAdmin(manager);
  const { id } = await ctx.params;
  if (Number(id) === manager.id) {
    return Response.json({ error: "You can't delete your own account" }, { status: 400 });
  }
  const db = await getDb();
  await db.delete(schema.managers).where(eq(schema.managers.id, Number(id)));
  return Response.json({ ok: true });
});
