import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = guard<Ctx>(async (req, ctx, manager) => {
  requireAdmin(manager);
  const { id } = await ctx.params;
  const body = await readJson<Partial<{ name: string; color: string; sortOrder: number; archived: boolean }>>(req);
  const db = await getDb();
  const [position] = await db.update(schema.positions).set(body).where(eq(schema.positions.id, Number(id))).returning();
  if (!position) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ position });
});
