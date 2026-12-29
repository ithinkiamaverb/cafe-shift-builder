import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  SHIFT_STATUSES,
  SHIFT_TRANSITIONS,
  nextShiftStatus,
  statusFromSquare,
  type TableEvent,
} from "@/lib/shift-status";
import type { ShiftStatus } from "@/db/schema";

const OLD: Record<TableEvent, (s: ShiftStatus) => ShiftStatus> = {
  edited_here: (s) => (s === "published" ? "edited_after_publish" : s), // PATCH /shifts/[id], fillSlot
  deleted_here: () => "edited_after_publish", // DELETE /shifts/[id]
  publish_accepted: () => "published", // publishSchedule
  gone_from_square: () => "draft", // pull (importFromSquare) and publish, after a 404
};

describe("nextShiftStatus", () => {
  for (const s of SHIFT_STATUSES) {
    for (const e of Object.keys(OLD) as TableEvent[]) {
      it(`${s} + ${e} matches the old hand-written rule`, () => {
        expect(nextShiftStatus(s, { type: e })).toBe(OLD[e](s));
      });
    }
  }

  it("the Square pull copies Square's state whatever the row held", () => {
    for (const s of SHIFT_STATUSES)
      for (const sq of SHIFT_STATUSES)
        expect(nextShiftStatus(s, { type: "pulled_from_square", squareStatus: sq })).toBe(sq);
  });

  it("auto-filling a published open shift makes publish send it", () => {
    const after = nextShiftStatus("published", { type: "edited_here" });
    expect(after).toBe("edited_after_publish");
    // publish.ts sends a shift with a Square id when its status is not "published"
    expect(after !== "published").toBe(true);
  });

  it("every status has every event", () => {
    for (const s of SHIFT_STATUSES) expect(Object.keys(SHIFT_TRANSITIONS[s]).sort()).toEqual(Object.keys(OLD).sort());
  });
});

describe("statusFromSquare", () => {
  it("matches the old planImport rule", () => {
    expect(statusFromSquare(false, false)).toBe("draft");
    expect(statusFromSquare(true, true)).toBe("published");
    expect(statusFromSquare(true, false)).toBe("edited_after_publish");
  });
});

// --- source guards: a new writer cannot skip the transition -------------------

const SRC = join(__dirname, "..", "src");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
const sources = files(SRC).map((p) => ({ path: relative(SRC, p), text: readFileSync(p, "utf8") }));

describe("shift status writers", () => {
  it("no file outside lib/shift-status.ts assigns a status literal", () => {
    const bad = sources
      .filter((f) => f.path !== join("lib", "shift-status.ts"))
      .flatMap((f) =>
        [...f.text.matchAll(/status:\s*"(draft|published|edited_after_publish)"(?!\s*\|)/g)].map((m) => `${f.path}: ${m[0]}`),
      );
    expect(bad).toEqual([]);
  });

  it("every shifts update that changes what staff see also sets status", () => {
    const STAFF = /\b(employeeId|startAt|endAt|squareJobId|breakMin|note)\b/;
    const bad: string[] = [];
    for (const f of sources) {
      for (const m of f.text.matchAll(/\.update\(schema\.shifts\)([\s\S]*?)\.where\(/g)) {
        const set = m[1];
        if (STAFF.test(set) && !/\bstatus:/.test(set)) bad.push(`${f.path}: ${set.replace(/\s+/g, " ").slice(0, 80)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("reconcile is report-only", () => {
  it("has no write to the shifts table", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../src/lib/square/reconcile.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/\.update\(schema\.shifts\)/);
    expect(src).not.toMatch(/nextShiftStatus/);
  });
});
