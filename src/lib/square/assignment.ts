/**
 * Resolve a team member's new Square location assignment when a manager edits
 * it. Pure + unit-tested. Enforces two safety rules:
 *   1. A scoped manager can only touch locations they manage — they can ADD or
 *      REMOVE their own locations, but assignments to locations outside their
 *      scope are preserved (they can't see them, so they can't strip them).
 *   2. An employee currently assigned to ALL locations can only be narrowed to
 *      specific locations by an all-locations admin.
 */

export interface CurrentAssignment {
  assignmentType: string | null; // Square assignment_type, or null
  locationIds: string[];
}

export function isAllLocations(current: CurrentAssignment): boolean {
  return (
    current.assignmentType === "ALL_CURRENT_AND_FUTURE_LOCATIONS" ||
    (current.assignmentType == null && current.locationIds.length === 0)
  );
}

export class AssignmentError extends Error {}

/** Add one location to an employee's explicit assignment (idempotent). */
export function addLocation(current: CurrentAssignment, locationId: string): string[] {
  if (isAllLocations(current)) {
    throw new AssignmentError("This employee is already assigned to all locations in Square.");
  }
  return [...new Set([...current.locationIds, locationId])].sort();
}

/** Remove one location; rejects emptying the assignment or touching an all-locations employee. */
export function removeLocation(current: CurrentAssignment, locationId: string): string[] {
  if (isAllLocations(current)) {
    throw new AssignmentError(
      "This employee is assigned to all locations in Square; an admin must set specific locations first.",
    );
  }
  const result = current.locationIds.filter((id) => id !== locationId).sort();
  if (result.length === 0) {
    throw new AssignmentError(
      "This is the employee's only location — an admin must reassign or deactivate them in Square instead.",
    );
  }
  return result;
}

/**
 * Compute the explicit location id list to send to Square.
 * @param chosen the in-scope locations the manager wants the employee on
 * @param manageable the location ids the manager can access (all, for admins)
 */
export function resolveExplicitAssignment(opts: {
  current: CurrentAssignment;
  chosen: string[];
  manageable: string[];
  isAdmin: boolean;
}): string[] {
  const { current, chosen, manageable, isAdmin } = opts;
  const manageableSet = new Set(manageable);

  if (isAllLocations(current) && !isAdmin) {
    throw new AssignmentError(
      "This employee is assigned to all locations in Square; only an all-locations admin can change that to specific locations.",
    );
  }

  const invalid = chosen.filter((id) => !manageableSet.has(id));
  if (invalid.length > 0) {
    throw new AssignmentError("You can only assign employees to locations you manage.");
  }

  // preserve assignments to locations the manager can't see (can't strip them);
  // an all-locations employee has no explicit ids to preserve
  const preserved = isAllLocations(current)
    ? []
    : current.locationIds.filter((id) => !manageableSet.has(id));

  const result = [...new Set([...preserved, ...chosen])].sort();
  if (result.length === 0) {
    throw new AssignmentError(
      "An employee must be assigned to at least one location (or set to all locations).",
    );
  }
  return result;
}
