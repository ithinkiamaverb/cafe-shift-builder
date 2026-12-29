import { eq, inArray, notInArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { SquareClient } from "./client";
import { recordRun } from "@/lib/sync-run";

export interface SyncSummary {
  locations: number;
  jobs: number;
  employeesUpserted: number;
  newEmployees: string[];
  deactivated: string[];
  wagesUpdated: number;
}

export async function runSquareSync(client?: SquareClient): Promise<SyncSummary> {
  const square = client ?? new SquareClient();
  return recordRun("square", () => doSync(square));
}

async function doSync(square: SquareClient): Promise<SyncSummary> {
  const db = await getDb();
  const now = new Date();

  // --- Locations ---
  const { locations: sqLocations = [] } = await square.listLocations();
  for (const loc of sqLocations) {
    await db
      .insert(schema.locations)
      .values({
        id: loc.id,
        name: loc.name ?? loc.id,
        timezone: loc.timezone ?? "America/Denver",
        status: loc.status ?? "ACTIVE",
        latitude: loc.coordinates?.latitude ?? null,
        longitude: loc.coordinates?.longitude ?? null,
        syncedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.locations.id,
        set: {
          name: loc.name ?? loc.id,
          timezone: loc.timezone ?? "America/Denver",
          status: loc.status ?? "ACTIVE",
          latitude: loc.coordinates?.latitude ?? null,
          longitude: loc.coordinates?.longitude ?? null,
          syncedAt: now,
          // targetLaborPct is app-native — untouched
        },
      });
  }

  // --- Jobs (color is app-native: only set on insert) ---
  const sqJobs = await square.listJobs();
  for (const job of sqJobs) {
    await db
      .insert(schema.jobs)
      .values({
        id: job.id,
        title: job.title ?? job.id,
        isTipEligible: job.is_tip_eligible ?? false,
        syncedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.jobs.id,
        set: {
          title: job.title ?? job.id,
          isTipEligible: job.is_tip_eligible ?? false,
          syncedAt: now,
        },
      });
  }

  const serviceEmails = new Set(
    [process.env.SQUARE_DASHBOARD_EMAIL, ...(process.env.SQUARE_SERVICE_EMAILS ?? "").split(",")]
      .map((e) => e?.trim().toLowerCase())
      .filter((e): e is string => !!e),
  );
  const members = (await square.listTeamMembers()).filter(
    (m) => !serviceEmails.has((m.email_address ?? "").toLowerCase()),
  );
  const existing = await db
    .select({ id: schema.employees.id, status: schema.employees.status })
    .from(schema.employees);
  const existingIds = new Set(existing.map((e) => e.id));

  const newEmployees: string[] = [];
  for (const m of members) {
    const displayName =
      [m.given_name, m.family_name].filter(Boolean).join(" ") || m.email_address || m.id;
    if (!existingIds.has(m.id)) newEmployees.push(displayName);
    await db
      .insert(schema.employees)
      .values({
        id: m.id,
        givenName: m.given_name,
        familyName: m.family_name,
        displayName,
        email: m.email_address,
        phone: m.phone_number,
        status: m.status ?? "ACTIVE",
        isOwner: m.is_owner ?? false,
        assignedLocationIds: m.assigned_locations?.location_ids ?? [],
        assignmentType: m.assigned_locations?.assignment_type ?? null,
        syncedAt: now,
        // needsTagging defaults true on insert — new hires are flagged for area tagging
      })
      .onConflictDoUpdate({
        target: schema.employees.id,
        set: {
          givenName: m.given_name,
          familyName: m.family_name,
          displayName,
          email: m.email_address,
          phone: m.phone_number,
          status: m.status ?? "ACTIVE",
          isOwner: m.is_owner ?? false,
          assignedLocationIds: m.assigned_locations?.location_ids ?? [],
          assignmentType: m.assigned_locations?.assignment_type ?? null,
          syncedAt: now,
          // app-native fields (min/preferred/maxHoursPerWeek, freeTags, needsTagging) untouched
        },
      });
  }

  // Members no longer returned by Square → mark INACTIVE (kept for history)
  const memberIds = members.map((m) => m.id);
  const deactivatedRows =
    memberIds.length > 0
      ? await db
          .update(schema.employees)
          .set({ status: "INACTIVE", syncedAt: now })
          .where(notInArray(schema.employees.id, memberIds))
          .returning({ name: schema.employees.displayName })
      : [];

  // --- Wages (per-member wage settings → employee_jobs) ---
  let wagesUpdated = 0;
  const CONCURRENCY = 5; // stay well under Square's ~10 QPS soft ceiling
  for (let i = 0; i < members.length; i += CONCURRENCY) {
    const batch = members.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (m) => {
        try {
          const { wage_setting } = await square.getWageSetting(m.id);
          for (const ja of wage_setting?.job_assignments ?? []) {
            if (!ja.job_id) continue;
            await db
              .insert(schema.employeeJobs)
              .values({
                employeeId: m.id,
                squareJobId: ja.job_id,
                jobTitle: ja.job_title ?? "",
                hourlyRateCents: ja.hourly_rate?.amount ?? null,
                currency: ja.hourly_rate?.currency ?? "USD",
              })
              .onConflictDoUpdate({
                target: [schema.employeeJobs.employeeId, schema.employeeJobs.squareJobId],
                set: {
                  jobTitle: ja.job_title ?? "",
                  hourlyRateCents: ja.hourly_rate?.amount ?? null,
                  currency: ja.hourly_rate?.currency ?? "USD",
                },
              });
            wagesUpdated++;
          }
        } catch {
          // members without wage settings 404 — fine, skip
        }
      }),
    );
  }

  return {
    locations: sqLocations.length,
    jobs: sqJobs.length,
    employeesUpserted: members.length,
    newEmployees,
    deactivated: deactivatedRows.map((r) => r.name),
    wagesUpdated,
  };
}
