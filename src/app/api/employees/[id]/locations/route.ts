import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { canAccessLocation, canSeeEmployee, isAdmin, requireAdmin, requireLocation } from "@/lib/auth";
import { SquareClient } from "@/lib/square/client";
import {
  resolveExplicitAssignment,
  addLocation,
  removeLocation,
  AssignmentError,
} from "@/lib/square/assignment";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Update an employee's Square location assignment and push it to Square
 * (UpdateTeamMember). The app's only write to the Square roster. Modes:
 *   { add: locationId }       — add the employee to a location you manage
 *   { remove: locationId }    — remove them from a location you manage
 *   { locationIds: [...] }    — set the exact in-scope set (edit-panel checkboxes)
 *   { allLocations: true }    — assign to all current & future (admin only)
 *
 * add/remove are gated on access to THAT location (so a manager can pull any
 * employee onto, or off, their own roster); they can never affect locations
 * they don't manage.
 */
export const POST = guard<Ctx>(async (req, ctx, manager) => {
  const { id } = await ctx.params;
  const body = await readJson<{
    add?: string;
    remove?: string;
    locationIds?: string[];
    allLocations?: boolean;
  }>(req);

  const db = await getDb();
  const [employee] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  if (!employee) return Response.json({ error: "Employee not found" }, { status: 404 });
  const current = {
    assignmentType: employee.assignmentType,
    locationIds: employee.assignedLocationIds ?? [],
  };

  // Authorize per mode (these throw 403 Responses that propagate to guard()).
  if (body.allLocations) requireAdmin(manager);
  else if (body.add) requireLocation(manager, body.add);
  else if (body.remove) requireLocation(manager, body.remove);
  else if (!canSeeEmployee(manager, employee.assignedLocationIds)) {
    return Response.json({ error: "You don't have access to this employee" }, { status: 403 });
  }

  // Compute the target assignment (AssignmentError → 400).
  let assignment:
    | { assignmentType: "ALL_CURRENT_AND_FUTURE_LOCATIONS" }
    | { assignmentType: "EXPLICIT_LOCATIONS"; locationIds: string[] };
  try {
    if (body.allLocations) {
      assignment = { assignmentType: "ALL_CURRENT_AND_FUTURE_LOCATIONS" };
    } else if (body.add) {
      assignment = { assignmentType: "EXPLICIT_LOCATIONS", locationIds: addLocation(current, body.add) };
    } else if (body.remove) {
      assignment = { assignmentType: "EXPLICIT_LOCATIONS", locationIds: removeLocation(current, body.remove) };
    } else {
      const all = await db
        .select()
        .from(schema.locations)
        .where(eq(schema.locations.status, "ACTIVE"))
        .orderBy(asc(schema.locations.name));
      const manageable = all.filter((l) => canAccessLocation(manager, l.id)).map((l) => l.id);
      assignment = {
        assignmentType: "EXPLICIT_LOCATIONS",
        locationIds: resolveExplicitAssignment({
          current,
          chosen: body.locationIds ?? [],
          manageable,
          isAdmin: isAdmin(manager),
        }),
      };
    }
  } catch (err) {
    if (err instanceof AssignmentError) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }

  // Push to Square, then reflect Square's authoritative response locally.
  let updated;
  try {
    updated = await new SquareClient().updateTeamMemberLocations(id, assignment);
  } catch (err) {
    return Response.json(
      { error: `Square update failed: ${err instanceof Error ? err.message : String(err)}` },
      { status: 502 },
    );
  }

  const [saved] = await db
    .update(schema.employees)
    .set({
      assignedLocationIds: updated.assigned_locations?.location_ids ?? [],
      assignmentType: updated.assigned_locations?.assignment_type ?? null,
      syncedAt: new Date(),
    })
    .where(eq(schema.employees.id, id))
    .returning();

  return Response.json({ employee: saved });
});
