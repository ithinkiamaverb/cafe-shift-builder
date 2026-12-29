import { desc } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson, requireEmployeeAccess } from "@/lib/api";
import { manualTimeOffHash } from "@/lib/scrape/normalize";

export const GET = guard(async () => {
  const db = await getDb();
  const entries = await db
    .select()
    .from(schema.timeOff)
    .orderBy(desc(schema.timeOff.createdAt))
    .limit(500);
  return Response.json({ entries });
});

export const POST = guard(async (req, _ctx, manager) => {
  const body = await readJson<{
    employeeId: string;
    startDate: string;
    endDate?: string;
    startTime?: string | null;
    endTime?: string | null;
    status?: "approved" | "pending" | "declined";
    reason?: string;
  }>(req);
  if (!body.employeeId || !body.startDate) {
    return Response.json({ error: "employeeId and startDate required" }, { status: 400 });
  }
  await requireEmployeeAccess(manager, body.employeeId);
  const record = {
    employeeName: "",
    startDate: body.startDate,
    endDate: body.endDate ?? body.startDate,
    startTime: body.startTime ?? null,
    endTime: body.endTime ?? null,
    status: body.status ?? ("approved" as const),
  };
  const db = await getDb();
  const inserted = await db
    .insert(schema.timeOff)
    .values({
      employeeId: body.employeeId,
      startDate: record.startDate,
      endDate: record.endDate,
      startTime: record.startTime,
      endTime: record.endTime,
      status: record.status,
      reason: body.reason ?? null,
      source: "manual",
      hash: manualTimeOffHash(body.employeeId, record),
    })
    .onConflictDoNothing({ target: schema.timeOff.hash })
    .returning();
  if (inserted.length === 0) {
    return Response.json({ error: "Identical entry already exists" }, { status: 409 });
  }
  return Response.json({ entry: inserted[0] });
});
