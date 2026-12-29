import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { canSeeEmployee } from "@/lib/auth";

type Ctx = { params: Promise<{ id: string }> };

/** Update app-native employee fields only (Square owns the rest). */
export const PATCH = guard<Ctx>(async (req, ctx, manager) => {
  const { id } = await ctx.params;
  const body = await readJson<Partial<{
    maxHoursPerWeek: number | null;
    minHoursPerWeek: number | null;
    preferredHoursPerWeek: number | null;
    freeTags: string[];
    workAreaIds: number[];
    positionIds: number[];
  }>>(req);
  const db = await getDb();
  const [target] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  if (!target) return Response.json({ error: "Not found" }, { status: 404 });
  if (!canSeeEmployee(manager, target.assignedLocationIds)) {
    return Response.json({ error: "You don't have access to this employee" }, { status: 403 });
  }

  // min ≤ preferred ≤ max, judged on the values after this update
  const min = body.minHoursPerWeek !== undefined ? body.minHoursPerWeek : target.minHoursPerWeek;
  const pref = body.preferredHoursPerWeek !== undefined ? body.preferredHoursPerWeek : target.preferredHoursPerWeek;
  const max = body.maxHoursPerWeek !== undefined ? body.maxHoursPerWeek : target.maxHoursPerWeek;
  for (const [label, v] of [["min", min], ["preferred", pref], ["max", max]] as const) {
    if (v != null && (!Number.isFinite(v) || v < 0 || v > 80)) {
      return Response.json({ error: `${label} hours must be between 0 and 80` }, { status: 400 });
    }
  }
  const ordered = [min, pref, max].filter((v): v is number => v != null);
  if (ordered.some((v, i) => i > 0 && v < ordered[i - 1])) {
    return Response.json({ error: "Hours must be in order: min ≤ preferred ≤ max" }, { status: 400 });
  }

  if (
    body.maxHoursPerWeek !== undefined ||
    body.minHoursPerWeek !== undefined ||
    body.preferredHoursPerWeek !== undefined ||
    body.freeTags !== undefined
  ) {
    await db
      .update(schema.employees)
      .set({
        ...(body.maxHoursPerWeek !== undefined && { maxHoursPerWeek: body.maxHoursPerWeek }),
        ...(body.minHoursPerWeek !== undefined && { minHoursPerWeek: body.minHoursPerWeek }),
        ...(body.preferredHoursPerWeek !== undefined && { preferredHoursPerWeek: body.preferredHoursPerWeek }),
        ...(body.freeTags !== undefined && { freeTags: body.freeTags }),
      })
      .where(eq(schema.employees.id, id));
  }

  if (body.workAreaIds !== undefined) {
    await db.delete(schema.employeeTags).where(eq(schema.employeeTags.employeeId, id));
    if (body.workAreaIds.length > 0) {
      await db
        .insert(schema.employeeTags)
        .values(body.workAreaIds.map((workAreaId) => ({ employeeId: id, workAreaId })));
    }
    await db
      .update(schema.employees)
      .set({ needsTagging: body.workAreaIds.length === 0 })
      .where(eq(schema.employees.id, id));
  }

  if (body.positionIds !== undefined) {
    // replace the person's position skills (Register, Barista, Toast…)
    await db.delete(schema.employeePositions).where(eq(schema.employeePositions.employeeId, id));
    if (body.positionIds.length > 0) {
      await db
        .insert(schema.employeePositions)
        .values([...new Set(body.positionIds)].map((positionId) => ({ employeeId: id, positionId })));
    }
  }

  const [employee] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  return Response.json({ employee });
});
