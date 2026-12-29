import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { requireLocation } from "@/lib/auth";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = guard<Ctx>(async (_req, ctx, manager) => {
  const { id } = await ctx.params;
  const db = await getDb();
  const [note] = await db.select().from(schema.dayNotes).where(eq(schema.dayNotes.id, Number(id)));
  if (!note) return Response.json({ error: "Not found" }, { status: 404 });
  requireLocation(manager, note.locationId);
  await db.delete(schema.dayNotes).where(eq(schema.dayNotes.id, Number(id)));
  return Response.json({ ok: true });
});
