import { describe, it, expect, beforeEach } from "vitest";
import { desc } from "drizzle-orm";
import { freshDb, fakeSquare } from "./helpers/testdb";
import * as schema from "@/db/schema";
import { fullError, recordRun } from "@/lib/sync-run";
import { pullProblem, runPull } from "@/lib/services/import-square";
import { SquareApiError } from "@/lib/square/client";

describe("fullError", () => {
  it("keeps the cause behind a database error", () => {
    const pg = Object.assign(new Error('duplicate key value violates unique constraint "shifts_square_shift_unique"'), {
      code: "23505",
      detail: "Key (square_shift_id)=(F2797MA2VEAWH) already exists.",
      constraint: "shifts_square_shift_unique",
    });
    const drizzle = new Error('Failed query: insert into "shifts" …', { cause: pg });
    const text = fullError(drizzle);
    expect(text).toContain("Failed query: insert");
    expect(text).toContain("duplicate key value");
    expect(text).toContain("F2797MA2VEAWH");
    expect(text).toContain("code 23505");
  });
  it("handles a thrown string and a cause that points at itself", () => {
    expect(fullError("boom")).toBe("boom");
    const loop = new Error("a") as Error & { cause?: unknown };
    loop.cause = loop;
    expect(fullError(loop)).toBe("a");
  });
});

describe("pullProblem", () => {
  it("is null when every location-week worked", () => {
    expect(pullProblem([{ location: "Mill Road", weekStart: "2026-11-16", inserted: 1 }])).toBeNull();
  });
  it("names each failed location-week with its whole error", () => {
    const long = "x".repeat(900);
    const p = pullProblem([
      { location: "Mill Road", weekStart: "2026-11-16", error: long },
      { location: "Kitchen", weekStart: "2026-11-16", inserted: 0 },
    ])!;
    expect(p).toContain("1 of 2 location-weeks failed");
    expect(p).toContain("Mill Road, week of 2026-11-16");
    expect(p).toContain(long); // not cut
  });
});

describe("recordRun and runPull write sync_runs", () => {
  let db: Awaited<ReturnType<typeof freshDb>>;
  beforeEach(async () => {
    db = await freshDb();
  });
  const lastRun = async () => (await db.select().from(schema.syncRuns).orderBy(desc(schema.syncRuns.id)).limit(1))[0];

  it("records ok with the whole result", async () => {
    await recordRun("reconcile", async () => ({ checked: 3 }));
    expect(await lastRun()).toMatchObject({ kind: "reconcile", status: "ok", summary: { checked: 3 }, error: null });
  });

  it("records a thrown error in full and rethrows", async () => {
    const err = new Error("Failed query: insert", { cause: new Error("duplicate key shifts_square_shift_unique") });
    await expect(recordRun("square", async () => { throw err; })).rejects.toBe(err);
    const run = await lastRun();
    expect(run.status).toBe("error");
    expect(run.error).toContain("duplicate key shifts_square_shift_unique");
    expect(run.finishedAt).not.toBeNull();
  });

  it("a pull with one failing location is an error row that still holds every week's result", async () => {
    await db.insert(schema.locations).values([
      { id: "GOOD", name: "Mill Road" },
      { id: "BAD", name: "Kitchen" },
    ]);
    await db.insert(schema.workAreas).values([
      { locationId: "GOOD", name: "All staff" },
      { locationId: "BAD", name: "All staff" },
    ]);
    const square = fakeSquare({
      searchScheduledShifts: async (f: { locationIds?: string[] }) => {
        if (f.locationIds?.[0] === "BAD") throw new SquareApiError(401, [{ code: "UNAUTHORIZED", detail: "This request could not be authorized." }], "/v2/labor/scheduled-shifts/search");
        return [];
      },
    });
    const weeks = await runPull({ weeks: 2, client: square, now: new Date("2026-11-17T18:00:00Z") });
    expect(weeks).toHaveLength(4);
    const run = await lastRun();
    expect(run.kind).toBe("pull");
    expect(run.status).toBe("error");
    expect(run.error).toContain("2 of 4 location-weeks failed");
    expect(run.error).toContain("Kitchen, week of 2026-11-16");
    expect(run.error).toContain("This request could not be authorized");
    expect((run.summary as unknown[]).length).toBe(4);
  });

  it("a clean pull is an ok row", async () => {
    await db.insert(schema.locations).values({ id: "GOOD", name: "Mill Road" });
    await db.insert(schema.workAreas).values({ locationId: "GOOD", name: "All staff" });
    await runPull({ weeks: 1, client: fakeSquare({ searchScheduledShifts: async () => [] }), now: new Date("2026-11-17T18:00:00Z") });
    expect(await lastRun()).toMatchObject({ kind: "pull", status: "ok", error: null });
  });
});
