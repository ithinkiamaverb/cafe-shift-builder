import { describe, it, expect } from "vitest";
import { batchForPublish } from "@/lib/square/batching";

function s(id: string, iso: string) {
  return { squareShiftId: id, startAt: new Date(iso) };
}

describe("batchForPublish", () => {
  it("returns empty for no shifts", () => {
    expect(batchForPublish([])).toEqual([]);
  });

  it("keeps a normal week in one batch", () => {
    const shifts = Array.from({ length: 30 }, (_, i) =>
      s(`x${i}`, `2026-06-${String(15 + (i % 7)).padStart(2, "0")}T08:00:00Z`),
    );
    const batches = batchForPublish(shifts);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(30);
  });

  it("splits batches over 100 shifts", () => {
    const shifts = Array.from({ length: 250 }, (_, i) =>
      s(`x${i}`, `2026-06-15T0${i % 10}:00:00Z`),
    );
    const batches = batchForPublish(shifts);
    expect(batches.map((b) => b.length)).toEqual([100, 100, 50]);
  });

  it("splits when the time span exceeds two weeks", () => {
    const batches = batchForPublish([
      s("a", "2026-06-01T08:00:00Z"),
      s("b", "2026-06-10T08:00:00Z"),
      s("c", "2026-06-20T08:00:00Z"), // >14 days after a
    ]);
    expect(batches).toHaveLength(2);
    expect(batches[0].map((x) => x.squareShiftId)).toEqual(["a", "b"]);
    expect(batches[1].map((x) => x.squareShiftId)).toEqual(["c"]);
  });

  it("sorts unsorted input chronologically before batching", () => {
    const batches = batchForPublish([
      s("late", "2026-06-20T08:00:00Z"),
      s("early", "2026-06-01T08:00:00Z"),
    ]);
    expect(batches).toHaveLength(2);
    expect(batches[0][0].squareShiftId).toBe("early");
  });

  it("every batch satisfies both constraints", () => {
    // randomish spread over 60 days
    const shifts = Array.from({ length: 333 }, (_, i) =>
      s(`x${i}`, new Date(Date.UTC(2026, 5, 1 + ((i * 7) % 60), i % 24)).toISOString()),
    );
    for (const batch of batchForPublish(shifts)) {
      expect(batch.length).toBeGreaterThan(0);
      expect(batch.length).toBeLessThanOrEqual(100);
      const times = batch.map((x) => x.startAt.getTime());
      expect(Math.max(...times) - Math.min(...times)).toBeLessThan(14 * 24 * 3600 * 1000);
    }
  });
});
