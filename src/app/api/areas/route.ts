import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { canAccessLocation, requireLocation } from "@/lib/auth";

export const GET = guard(async (_req, _ctx, manager) => {
  const db = await getDb();
  const areas = (
    await db
      .select()
      .from(schema.workAreas)
      .orderBy(asc(schema.workAreas.locationId), asc(schema.workAreas.sortOrder))
  ).filter((a) => canAccessLocation(manager, a.locationId));
  return Response.json({ areas });
});

export const POST = guard(async (req, _ctx, manager) => {
  const body = await readJson<{
    locationId: string;
    name: string;
    defaultSquareJobId?: string;
    color?: string;
    weeklyBudgetCents?: number | null;
    minCoverage?: number | null;
    squareJobIds?: string[] | null;
  }>(req);
  if (!body.locationId || !body.name?.trim()) {
    return Response.json({ error: "locationId and name required" }, { status: 400 });
  }
  requireLocation(manager, body.locationId);
  const db = await getDb();
  const [area] = await db
    .insert(schema.workAreas)
    .values({
      locationId: body.locationId,
      name: body.name.trim(),
      defaultSquareJobId: body.defaultSquareJobId ?? null,
      color: body.color ?? "#0ea5e9",
      weeklyBudgetCents: body.weeklyBudgetCents ?? null,
      minCoverage: body.minCoverage ?? null,
      squareJobIds: body.squareJobIds ?? null,
    })
    .returning();
  return Response.json({ area });
});
