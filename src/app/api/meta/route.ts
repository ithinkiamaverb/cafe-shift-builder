import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { canAccessLocation } from "@/lib/auth";

/**
 * Bootstrap data for pickers: locations, work areas, jobs, current manager.
 * Location-scoped managers only receive their own locations and areas.
 */
export const GET = guard(async (_req, _ctx, manager) => {
  const db = await getDb();
  const locations = (
    await db
      .select()
      .from(schema.locations)
      .where(eq(schema.locations.status, "ACTIVE"))
      .orderBy(asc(schema.locations.name))
  ).filter((l) => canAccessLocation(manager, l.id));
  const locationIds = new Set(locations.map((l) => l.id));
  const areas = (
    await db
      .select()
      .from(schema.workAreas)
      .where(eq(schema.workAreas.archived, false))
      .orderBy(asc(schema.workAreas.sortOrder), asc(schema.workAreas.name))
  ).filter((a) => locationIds.has(a.locationId));
  const jobs = await db.select().from(schema.jobs).orderBy(asc(schema.jobs.title));
  return Response.json({
    manager,
    locations,
    areas,
    jobs,
    squareEnv: process.env.SQUARE_ENV ?? "demo",
  });
});
