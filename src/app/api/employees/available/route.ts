import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { isAllLocations } from "@/lib/square/assignment";

/**
 * Active employees who could be ADDED to a location's roster — i.e. not
 * already assigned there and not already on all locations. Used by the
 * roster "Add employee" picker. Requires access to the target location.
 */
export const GET = guard(async (req, _ctx, manager) => {
  const url = new URL(req.url);
  const locationId = url.searchParams.get("locationId");
  if (!locationId) return Response.json({ error: "locationId required" }, { status: 400 });
  requireLocation(manager, locationId);

  const db = await getDb();
  const locations = await db.select().from(schema.locations);
  const nameById = new Map(locations.map((l) => [l.id, l.name]));

  const employees = await db
    .select()
    .from(schema.employees)
    .where(eq(schema.employees.status, "ACTIVE"))
    .orderBy(asc(schema.employees.displayName));

  const candidates = employees
    .filter((e) => {
      const current = { assignmentType: e.assignmentType, locationIds: e.assignedLocationIds ?? [] };
      if (isAllLocations(current)) return false; // already on every roster
      return !(e.assignedLocationIds ?? []).includes(locationId);
    })
    .map((e) => ({
      id: e.id,
      displayName: e.displayName,
      currentLocations: (e.assignedLocationIds ?? []).map((id) => nameById.get(id) ?? "other"),
    }));

  return Response.json({ candidates });
});
