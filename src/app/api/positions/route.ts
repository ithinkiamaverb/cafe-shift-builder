import { asc } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";

/** Positions (Register, Barista, Toast…) — app-native, shared by every location. */
export const GET = guard(async () => {
  const db = await getDb();
  const positions = await db.select().from(schema.positions).orderBy(asc(schema.positions.sortOrder), asc(schema.positions.name));
  return Response.json({ positions });
});

export const POST = guard(async (req, _ctx, manager) => {
  requireAdmin(manager);
  const body = await readJson<{ name?: string; color?: string; sortOrder?: number }>(req);
  const name = body.name?.trim();
  if (!name) return Response.json({ error: "name required" }, { status: 400 });
  const db = await getDb();
  const [position] = await db
    .insert(schema.positions)
    .values({ name, color: body.color ?? "#6366f1", sortOrder: body.sortOrder ?? 0 })
    .onConflictDoNothing({ target: schema.positions.name })
    .returning();
  if (!position) return Response.json({ error: `A position named "${name}" already exists` }, { status: 409 });
  return Response.json({ position });
});
