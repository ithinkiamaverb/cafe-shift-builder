import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";

export const POST = guard(async (req) => {
  const body = await readJson<{ scrapedName: string; employeeId: string }>(req);
  if (!body.scrapedName?.trim() || !body.employeeId) {
    return Response.json({ error: "scrapedName and employeeId required" }, { status: 400 });
  }
  const db = await getDb();
  await db
    .insert(schema.nameMappings)
    .values({ scrapedName: body.scrapedName.trim().toLowerCase(), employeeId: body.employeeId })
    .onConflictDoUpdate({
      target: schema.nameMappings.scrapedName,
      set: { employeeId: body.employeeId },
    });
  return Response.json({ ok: true });
});
