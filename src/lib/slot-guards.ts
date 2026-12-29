/** Shared checks for the slot routes (route files may only export HTTP handlers). */
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireLocation } from "@/lib/auth";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function requireAreaLocation(workAreaId: number, manager: Parameters<typeof requireLocation>[0]) {
  const db = await getDb();
  const [area] = await db.select().from(schema.workAreas).where(eq(schema.workAreas.id, workAreaId));
  if (!area) throw Response.json({ error: "Work area not found" }, { status: 404 });
  requireLocation(manager, area.locationId);
  return area;
}

export function validateSlot(b: { startTime?: string; endTime?: string; dayType?: string; daysOfWeek?: number[] | null }) {
  if (b.dayType !== undefined && b.dayType !== "weekday" && b.dayType !== "weekend") return "dayType must be weekday or weekend";
  if (b.daysOfWeek) {
    const allowed = b.dayType === "weekend" ? [6, 0] : [1, 2, 3, 4, 5];
    if (b.daysOfWeek.some((d) => !allowed.includes(d))) return `daysOfWeek must be within the ${b.dayType ?? "weekday"} days`;
  }
  if (b.startTime !== undefined && !HHMM.test(b.startTime)) return "startTime must be HH:MM";
  if (b.endTime !== undefined && !HHMM.test(b.endTime)) return "endTime must be HH:MM";
  if (b.startTime && b.endTime && b.endTime <= b.startTime) return "end must be after start (overnight slots are not supported)";
  return null;
}


export async function requireScheduleLocation(scheduleId: number, manager: Parameters<typeof requireLocation>[0]) {
  const db = await getDb();
  const [sched] = await db.select().from(schema.schedules).where(eq(schema.schedules.id, scheduleId));
  if (!sched) throw Response.json({ error: "Schedule not found" }, { status: 404 });
  requireLocation(manager, sched.locationId);
  return sched;
}

export const DATE = /^\d{4}-\d{2}-\d{2}$/;
