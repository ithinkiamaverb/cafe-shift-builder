import { asc } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { canAccessLocation, canSeeEmployee } from "@/lib/auth";
import { getSyncStatus } from "@/lib/services/schedule";

export const GET = guard(async (_req, _ctx, manager) => {
  const db = await getDb();
  const employees = (
    await db
      .select()
      .from(schema.employees)
      .orderBy(asc(schema.employees.status), asc(schema.employees.displayName))
  ).filter((e) => canSeeEmployee(manager, e.assignedLocationIds));
  const visibleIds = new Set(employees.map((e) => e.id));
  const tags = (await db.select().from(schema.employeeTags)).filter((t) =>
    visibleIds.has(t.employeeId),
  );
  const wages = (await db.select().from(schema.employeeJobs)).filter((w) =>
    visibleIds.has(w.employeeId),
  );
  const areas = (await db.select().from(schema.workAreas)).filter((a) =>
    canAccessLocation(manager, a.locationId),
  );
  const sync = await getSyncStatus();
  const positions = await db.select().from(schema.positions).orderBy(asc(schema.positions.sortOrder), asc(schema.positions.name));
  const employeePositions = (await db.select().from(schema.employeePositions)).filter((p) => visibleIds.has(p.employeeId));
  return Response.json({ employees, tags, wages, areas, positions, employeePositions, sync: sync.latest });
});
