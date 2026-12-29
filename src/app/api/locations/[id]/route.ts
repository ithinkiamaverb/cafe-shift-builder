import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireLocation } from "@/lib/auth";

type Ctx = { params: Promise<{ id: string }> };

/** Update app-native location fields (Square owns the rest). */
export const PATCH = guard<Ctx>(async (req, ctx, manager) => {
  const { id } = await ctx.params;
  requireLocation(manager, id);
  const body = await readJson<Partial<{ targetLaborPct: number | null }>>(req);
  const db = await getDb();
  const [location] = await db
    .update(schema.locations)
    .set({
      ...(body.targetLaborPct !== undefined && {
        targetLaborPct: body.targetLaborPct === null ? null : Math.max(1, Math.min(99, body.targetLaborPct)),
      }),
    })
    .where(eq(schema.locations.id, id))
    .returning();
  if (!location) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ location });
});
