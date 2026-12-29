import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireLocation } from "@/lib/auth";

export const POST = guard(async (req, _ctx, manager) => {
  const body = await readJson<{ locationId: string; date: string; note: string }>(req);
  if (!body.locationId || !body.date || !body.note?.trim()) {
    return Response.json({ error: "locationId, date, note required" }, { status: 400 });
  }
  requireLocation(manager, body.locationId);
  const db = await getDb();
  const [note] = await db
    .insert(schema.dayNotes)
    .values({ locationId: body.locationId, date: body.date, note: body.note.trim() })
    .returning();
  return Response.json({ note });
});
