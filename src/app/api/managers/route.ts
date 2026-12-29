import { asc, count, max } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { hashPassword, requireAdmin } from "@/lib/auth";

/** Manager management is admin-only (all-locations managers). */
export const GET = guard(async (_req, _ctx, manager) => {
  requireAdmin(manager);
  const db = await getDb();
  const rows = await db
    .select({
      id: schema.managers.id,
      email: schema.managers.email,
      name: schema.managers.name,
      locationIds: schema.managers.locationIds,
      createdAt: schema.managers.createdAt,
      lastSignInAt: schema.managers.lastSignInAt,
      lastSeenAt: schema.managers.lastSeenAt,
    })
    .from(schema.managers)
    .orderBy(asc(schema.managers.name));
  // the last publish each manager made, from the publish log
  const published = await db
    .select({ managerId: schema.publishLog.managerId, last: max(schema.publishLog.createdAt), count: count() })
    .from(schema.publishLog)
    .groupBy(schema.publishLog.managerId);
  const byManager = new Map(published.map((p) => [p.managerId, p]));
  return Response.json({
    managers: rows.map((m) => ({ ...m, lastPublishAt: byManager.get(m.id)?.last ?? null, publishCount: byManager.get(m.id)?.count ?? 0 })),
  });
});

export const POST = guard(async (req, _ctx, manager) => {
  requireAdmin(manager);
  const body = await readJson<{
    name: string;
    email: string;
    password?: string; // optional: blank = Google-only login
    locationIds?: string[]; // empty/omitted = admin (all locations)
  }>(req);
  if (!body.name?.trim() || !body.email?.trim()) {
    return Response.json({ error: "name and email required" }, { status: 400 });
  }
  if (body.password && body.password.length < 8) {
    return Response.json({ error: "Password must be at least 8 characters" }, { status: 400 });
  }
  const passwordHash = body.password ? hashPassword(body.password) : null;
  const locationIds = body.locationIds?.length ? body.locationIds : null;
  const db = await getDb();
  const [created] = await db
    .insert(schema.managers)
    .values({
      name: body.name.trim(),
      email: body.email.trim().toLowerCase(),
      passwordHash,
      locationIds,
    })
    .onConflictDoUpdate({
      target: schema.managers.email,
      set: { name: body.name.trim(), passwordHash, locationIds },
    })
    .returning({
      id: schema.managers.id,
      email: schema.managers.email,
      name: schema.managers.name,
      locationIds: schema.managers.locationIds,
    });
  return Response.json({ manager: created });
});
