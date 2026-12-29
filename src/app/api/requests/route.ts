import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { canSeeEmployee } from "@/lib/auth";
import { getSyncStatus } from "@/lib/services/schedule";
import { timeOffImpacts } from "@/lib/services/coverage";
import { utcToLocalDate } from "@/lib/time";

export const GET = guard(async (_req, _ctx, manager) => {
  const db = await getDb();
  const employees = (await db.select().from(schema.employees)).filter((e) =>
    canSeeEmployee(manager, e.assignedLocationIds),
  );
  // former staff (INACTIVE in Square) are hidden: their old requests change nobody's coverage
  const visibleIds = new Set(employees.filter((e) => e.status === "ACTIVE").map((e) => e.id));
  const timeOffRows = (
    await db.select().from(schema.timeOff).orderBy(desc(schema.timeOff.startDate)).limit(2000)
  ).filter((t) => visibleIds.has(t.employeeId));
  const availabilityRows = (
    await db
      .select()
      .from(schema.availability)
      .orderBy(desc(schema.availability.createdAt))
      .limit(300)
  ).filter((a) => visibleIds.has(a.employeeId));
  const mappings = await db.select().from(schema.nameMappings);
  // where each person actually works = the locations of their area tags (Square's
  // assigned locations list everyone everywhere after the Toast merge)
  const tagRows = await db
    .select({ employeeId: schema.employeeTags.employeeId, locationId: schema.workAreas.locationId })
    .from(schema.employeeTags)
    .innerJoin(schema.workAreas, eq(schema.employeeTags.workAreaId, schema.workAreas.id));
  const employeeLocations: Record<string, string[]> = {};
  for (const t of tagRows) {
    const list = (employeeLocations[t.employeeId] ??= []);
    if (!list.includes(t.locationId)) list.push(t.locationId);
  }
  const sync = await getSyncStatus();
  const coverageWarnings = await timeOffImpacts(timeOffRows, utcToLocalDate(new Date(), "America/Denver"));
  return Response.json({
    timeOff: timeOffRows,
    coverageWarnings,
    employeeLocations,
    availability: availabilityRows,
    employees,
    nameMappings: mappings,
    sync: sync.latest,
    recentRuns: sync.recent,
  });
});
