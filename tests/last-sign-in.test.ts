import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { freshDb } from "./helpers/testdb";
import * as schema from "@/db/schema";
import { createSession, touchLastSeen, SEEN_EVERY_MS } from "@/lib/auth";
import { agoParts, agoText } from "@/lib/ago";

let db: Awaited<ReturnType<typeof freshDb>>;
const manager = async () => (await db.select().from(schema.managers).where(eq(schema.managers.id, 1)))[0];

beforeEach(async () => {
  db = await freshDb();
  await db.insert(schema.managers).values({ id: 1, email: "marcus@test.local", name: "Marcus Bell" });
});

describe("last sign-in", () => {
  it("a manager who never signed in has no times", async () => {
    expect(await manager()).toMatchObject({ lastSignInAt: null, lastSeenAt: null });
  });
  it("signing in records the time", async () => {
    const before = Date.now();
    await createSession(1);
    const m = await manager();
    expect(m.lastSignInAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(m.lastSeenAt).toEqual(m.lastSignInAt);
  });
  it("activity is written at most once every 10 minutes", async () => {
    const t0 = new Date("2026-11-17T16:00:00Z");
    expect(await touchLastSeen(1, null, t0)).toBe(true);
    expect((await manager()).lastSeenAt).toEqual(t0);
    expect(await touchLastSeen(1, t0, new Date(t0.getTime() + SEEN_EVERY_MS - 1))).toBe(false);
    expect((await manager()).lastSeenAt).toEqual(t0);
    const later = new Date(t0.getTime() + SEEN_EVERY_MS);
    expect(await touchLastSeen(1, t0, later)).toBe(true);
    expect((await manager()).lastSeenAt).toEqual(later);
  });
  it("the migration's backfill takes each manager's newest login on file", async () => {
    await db.insert(schema.managers).values({ id: 2, email: "dana@test.local", name: "Dana Whitlock" });
    const exp = new Date("2026-12-31T00:00:00Z");
    await db.insert(schema.sessions).values([
      { token: "a", managerId: 2, expiresAt: exp, createdAt: new Date("2026-11-10T15:00:00Z") },
      { token: "b", managerId: 2, expiresAt: exp, createdAt: new Date("2026-11-16T18:45:00Z") },
    ]);
    // the same statement as drizzle/0016
    await db.execute(`UPDATE "managers" m SET "last_sign_in_at" = s.latest FROM (SELECT manager_id, max(created_at) AS latest FROM "sessions" GROUP BY manager_id) s WHERE s.manager_id = m.id AND m."last_sign_in_at" IS NULL;`);
    const rows = await db.select().from(schema.managers);
    expect(rows.find((r) => r.id === 2)!.lastSignInAt).toEqual(new Date("2026-11-16T18:45:00Z"));
    expect(rows.find((r) => r.id === 1)!.lastSignInAt).toBeNull();
  });
});

describe("agoText", () => {
  const now = new Date("2026-11-17T21:00:00Z"); // Tue 2:00 PM Denver
  const tz = "America/Denver";
  it("reads as a person would say it", () => {
    expect(agoText(null, now, tz)).toBe("never");
    expect(agoText("2026-11-17T16:12:00Z", now, tz)).toBe("today 9:12 AM");
    expect(agoText("2026-11-16T23:05:00Z", now, tz)).toBe("yesterday 4:05 PM");
    expect(agoText("2026-11-14T18:00:00Z", now, tz)).toBe("3 days ago (Sat 11/14)");
    // the Settings table shows the date on its own small line
    expect(agoParts("2026-11-14T18:00:00Z", now, tz)).toEqual({ main: "3 days ago", sub: "Sat 11/14" });
    expect(agoParts("2026-11-17T16:12:00Z", now, tz)).toEqual({ main: "today 9:12 AM" });
    expect(agoParts(null, now, tz)).toEqual({ main: "never" });
  });
});
