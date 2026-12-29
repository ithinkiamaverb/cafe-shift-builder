import { desc } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { canAccessLocation } from "@/lib/auth";

export const GET = guard(async (_req, _ctx, manager) => {
  const db = await getDb();
  const entries = (
    await db.select().from(schema.publishLog).orderBy(desc(schema.publishLog.createdAt)).limit(200)
  ).filter((e) => !e.locationId || canAccessLocation(manager, e.locationId));
  const areas = await db.select().from(schema.workAreas);
  const locations = (await db.select().from(schema.locations)).filter((l) =>
    canAccessLocation(manager, l.id),
  );
  return Response.json({ entries, areas, locations });
});
