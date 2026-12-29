import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireLocation } from "@/lib/auth";

type Ctx = { params: Promise<{ id: string }> };

async function requireAreaAccess(id: number, manager: Parameters<typeof requireLocation>[0]) {
  const db = await getDb();
  const [area] = await db.select().from(schema.workAreas).where(eq(schema.workAreas.id, id));
  if (!area) throw Response.json({ error: "Not found" }, { status: 404 });
  requireLocation(manager, area.locationId);
}

export const PATCH = guard<Ctx>(async (req, ctx, manager) => {
  const { id } = await ctx.params;
  await requireAreaAccess(Number(id), manager);
  const body = await readJson<Partial<{
    name: string;
    defaultSquareJobId: string | null;
    color: string;
    weeklyBudgetCents: number | null;
    minCoverage: number | null;
    squareJobIds: string[] | null;
    sortOrder: number;
    archived: boolean;
  }>>(req);
  const db = await getDb();
  const [area] = await db
    .update(schema.workAreas)
    .set(body)
    .where(eq(schema.workAreas.id, Number(id)))
    .returning();
  if (!area) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ area });
});

export const DELETE = guard<Ctx>(async (_req, ctx, manager) => {
  const { id } = await ctx.params;
  await requireAreaAccess(Number(id), manager);
  const db = await getDb();
  // archive rather than delete — schedules/history reference areas
  const [area] = await db
    .update(schema.workAreas)
    .set({ archived: true })
    .where(eq(schema.workAreas.id, Number(id)))
    .returning();
  if (!area) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ ok: true });
});
