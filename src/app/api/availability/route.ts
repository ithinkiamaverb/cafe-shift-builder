import { desc } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson, requireEmployeeAccess } from "@/lib/api";
import { manualAvailabilityHash } from "@/lib/scrape/normalize";

export const GET = guard(async () => {
  const db = await getDb();
  const entries = await db
    .select()
    .from(schema.availability)
    .orderBy(desc(schema.availability.createdAt))
    .limit(500);
  return Response.json({ entries });
});

export const POST = guard(async (req, _ctx, manager) => {
  const body = await readJson<{
    employeeId: string;
    dayOfWeek?: number | null;
    startDate?: string | null;
    endDate?: string | null;
    startTime?: string | null;
    endTime?: string | null;
    type: "available" | "unavailable" | "preferred";
  }>(req);
  if (!body.employeeId || !body.type) {
    return Response.json({ error: "employeeId and type required" }, { status: 400 });
  }
  if (body.dayOfWeek == null && !body.startDate) {
    return Response.json({ error: "dayOfWeek or a date range required" }, { status: 400 });
  }
  await requireEmployeeAccess(manager, body.employeeId);
  const record = {
    employeeName: "",
    dayOfWeek: body.dayOfWeek ?? null,
    startDate: body.startDate ?? null,
    endDate: body.endDate ?? body.startDate ?? null,
    startTime: body.startTime ?? null,
    endTime: body.endTime ?? null,
    type: body.type,
  };
  const db = await getDb();
  const inserted = await db
    .insert(schema.availability)
    .values({
      employeeId: body.employeeId,
      dayOfWeek: record.dayOfWeek,
      startDate: record.startDate,
      endDate: record.endDate,
      startTime: record.startTime,
      endTime: record.endTime,
      type: record.type,
      source: "manual",
      hash: manualAvailabilityHash(body.employeeId, record),
    })
    .onConflictDoNothing({ target: schema.availability.hash })
    .returning();
  if (inserted.length === 0) {
    return Response.json({ error: "Identical entry already exists" }, { status: 409 });
  }
  return Response.json({ entry: inserted[0] });
});
