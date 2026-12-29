/**
 * Answers Square requests in memory when SQUARE_ENV is "demo" (the default), so the whole
 * app runs with no account and no network. Shifts go to FakeSquare. Sales and timecards are
 * made up, and the same date always gives the same numbers.
 */
import { and, eq, gte, isNotNull } from "drizzle-orm";
import type { SquareDraftShiftDetails, SquareScheduledShift } from "./client";
import type { FakeSquare } from "./fake-square";

const g = globalThis as typeof globalThis & { __demoSquare?: Promise<FakeSquare> };

/** Loaded once per process: whatever the database says is published, "Square" already has. */
function store(): Promise<FakeSquare> {
  g.__demoSquare ??= (async () => {
    const [{ FakeSquare }, { getDb, schema }] = await Promise.all([import("./fake-square"), import("@/db/client")]);
    const square = new FakeSquare();
    const db = await getDb();
    const rows = await db
      .select({ shift: schema.shifts, locationId: schema.schedules.locationId })
      .from(schema.shifts)
      .innerJoin(schema.schedules, eq(schema.shifts.scheduleId, schema.schedules.id))
      .where(and(isNotNull(schema.shifts.squareShiftId), gte(schema.shifts.startAt, new Date(Date.now() - 60 * 86_400_000))));
    for (const { shift: s, locationId } of rows) {
      square.seed(
        s.squareShiftId!,
        {
          team_member_id: s.employeeId ?? undefined,
          location_id: locationId,
          job_id: s.squareJobId,
          start_at: s.startAt.toISOString(),
          end_at: s.endAt.toISOString(),
          notes: s.note ?? undefined,
        } as SquareDraftShiftDetails,
        { published: true, version: s.squareVersion ?? 1 },
      );
    }
    return square;
  })();
  return g.__demoSquare;
}

/** A steady pseudo-random number from 0 to 1 for a text key. */
export function demoNoise(key: string): number {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

const BASE_DAILY_SALES: Record<string, number> = { DEMO_HARBOR: 310_000, DEMO_MILL: 205_000 };

export function demoSales(locationId: string, startAtIso: string): number {
  const start = new Date(startAtIso);
  if (start.getTime() > Date.now()) return 0;
  const weekend = [0, 6].includes(new Date(start.getTime() + 12 * 3_600_000).getUTCDay());
  const base = BASE_DAILY_SALES[locationId] ?? 180_000;
  return Math.round(base * (weekend ? 1.35 : 1) * (0.9 + 0.2 * demoNoise(locationId + startAtIso.slice(0, 10))));
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const demoFetch: typeof fetch = async (input, init) => {
  const path = new URL(String(input)).pathname;
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  const square = await store();
  try {
    if (path === "/v2/labor/scheduled-shifts" && method === "POST")
      return json(await square.createScheduledShift(body.scheduled_shift.draft_shift_details, body.idempotency_key));

    if (path === "/v2/labor/scheduled-shifts/bulk-publish")
      return json(
        await square.bulkPublishScheduledShifts(
          Object.entries(body.scheduled_shifts as Record<string, { version?: number }>).map(([id, v]) => ({ id, version: v.version })),
        ),
      );

    if (path === "/v2/labor/scheduled-shifts/search") {
      const f = body.query?.filter ?? {};
      const from = f.start?.start_at ?? "";
      const to = f.start?.end_at ?? "9999";
      const all = (await square.searchScheduledShifts()) as SquareScheduledShift[];
      return json({
        scheduled_shifts: all.filter((s) => {
          const d = s.draft_shift_details;
          const at = d?.start_at ? new Date(d.start_at).toISOString() : "";
          return (!f.location_ids || f.location_ids.includes(d?.location_id)) && at >= from && at < to;
        }),
      });
    }

    const one = path.match(/^\/v2\/labor\/scheduled-shifts\/([^/]+)$/);
    if (one && method === "GET") return json(await square.retrieveScheduledShift(one[1]));
    if (one && method === "PUT") return json(await square.updateScheduledShift(one[1], body.scheduled_shift));

    if (path === "/v2/orders/search") {
      const net = demoSales(body.location_ids[0], body.query.filter.date_time_filter.closed_at.start_at);
      return json({ orders: net ? [{ state: "COMPLETED", total_money: { amount: net } }] : [] });
    }

    if (path === "/v2/labor/timecards/search") {
      const f = body.query.filter;
      const now = Date.now();
      const all = (await square.searchScheduledShifts()) as SquareScheduledShift[];
      return json({
        timecards: all.flatMap((s) => {
          const d = s.published_shift_details;
          if (!d?.team_member_id || !d.start_at || !d.end_at || !f.location_ids.includes(d.location_id)) return [];
          const start = new Date(d.start_at).getTime();
          const end = new Date(d.end_at).getTime();
          if (end > now || start < Date.parse(f.start.start_at) || start >= Date.parse(f.start.end_at)) return [];
          // people clock in a little early or late
          const drift = (demoNoise(s.id ?? "") - 0.4) * 20 * 60_000;
          return [{ id: `TC-${s.id}`, team_member_id: d.team_member_id, start_at: new Date(start).toISOString(), end_at: new Date(end + drift).toISOString() }];
        }),
      });
    }
  } catch (err) {
    const e = err as { status?: number; errors?: unknown };
    if (e.status) return json({ errors: e.errors }, e.status);
    throw err;
  }
  return json({ errors: [{ code: "DEMO", detail: "This needs a real Square account. The demo runs without one." }] }, 400);
};
