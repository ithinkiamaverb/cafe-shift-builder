import { describe, it, expect } from "vitest";
import { planImport, planVanished, type ImportArea, type LocalShift } from "@/lib/services/import-square";
import type { SquareScheduledShift } from "@/lib/square/client";

const FOH: ImportArea = { id: 1, name: "FOH", squareJobIds: ["SERVER", "BARISTA"], employeeIds: ["ana"] };
const BOH: ImportArea = { id: 2, name: "BOH", squareJobIds: ["COOK", "DISH"], employeeIds: ["bo"] };

function sq(id: string, job: string, opts: { who?: string; version?: number; published?: boolean; draftDiffers?: boolean; deleted?: boolean } = {}): SquareScheduledShift {
  const d = {
    location_id: "LOC",
    job_id: job,
    team_member_id: opts.who,
    start_at: "2026-10-26T13:00:00Z",
    end_at: "2026-10-26T21:00:00Z",
    ...(opts.deleted ? { is_deleted: true } : {}),
  };
  return {
    id,
    version: opts.version ?? 1,
    draft_shift_details: opts.draftDiffers ? { ...d, end_at: "2026-10-26T22:00:00Z" } : d,
    ...(opts.published ? { published_shift_details: d } : {}),
  };
}
const local = (squareShiftId: string, over: Partial<LocalShift> = {}): LocalShift => ({
  id: `local-${squareShiftId}`,
  squareShiftId,
  squareVersion: 1,
  status: "published",
  editedHere: false,
  ...over,
});

describe("planImport", () => {
  it("puts each shift in the area whose job list holds its job", () => {
    const plan = planImport([sq("a", "SERVER", { who: "ana" }), sq("b", "COOK", { who: "bo" })], [], [FOH, BOH]);
    expect(plan.insert.map((p) => [p.squareShiftId, p.areaId])).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
  });

  it("reports a job no area covers instead of guessing (e.g. Manager)", () => {
    const plan = planImport([sq("m", "MANAGER")], [], [FOH, BOH]);
    expect(plan.insert).toEqual([]);
    expect(plan.skipped).toEqual([{ squareShiftId: "m", jobId: "MANAGER", reason: "no area covers this job" }]);
  });

  it("an area with no job list takes any job (café 'All staff')", () => {
    const all: ImportArea = { id: 9, name: "All staff", squareJobIds: null, employeeIds: [] };
    expect(planImport([sq("x", "ANYTHING")], [], [all]).insert[0].areaId).toBe(9);
  });

  it("breaks a tie between areas by where the person is tagged, else skips", () => {
    const a: ImportArea = { id: 1, name: "A", squareJobIds: ["LEAD"], employeeIds: ["ana"] };
    const b: ImportArea = { id: 2, name: "B", squareJobIds: ["LEAD"], employeeIds: ["bo"] };
    expect(planImport([sq("t", "LEAD", { who: "bo" })], [], [a, b]).insert[0].areaId).toBe(2);
    expect(planImport([sq("u", "LEAD", { who: "zed" })], [], [a, b]).skipped[0].reason).toBe("more than one area covers this job");
  });

  it("sets status from Square: draft only / published / published with unpublished edits", () => {
    const plan = planImport(
      [sq("d", "COOK"), sq("p", "COOK", { published: true }), sq("e", "COOK", { published: true, draftDiffers: true })],
      [],
      [BOH],
    );
    expect(plan.insert.map((p) => [p.squareShiftId, p.status])).toEqual([
      ["d", "draft"],
      ["p", "published"],
      ["e", "edited_after_publish"],
    ]);
  });

  it("leaves a known shift alone when the version matches", () => {
    const plan = planImport([sq("a", "COOK", { version: 3 })], [local("a", { squareVersion: 3 })], [BOH]);
    expect(plan).toMatchObject({ insert: [], update: [], unchanged: 1 });
  });

  it("updates a known shift changed in Square when the app has no unpublished edits", () => {
    const plan = planImport([sq("a", "COOK", { version: 4 })], [local("a", { squareVersion: 3 })], [BOH]);
    expect(plan.update.map((u) => [u.localId, u.version])).toEqual([["local-a", 4]]);
  });

  it("keeps the app's version when both sides changed (conflict)", () => {
    const edited = planImport([sq("a", "COOK", { version: 4 })], [local("a", { status: "edited_after_publish", editedHere: true })], [BOH]);
    expect(edited.update).toEqual([]);
    expect(edited.conflicts).toHaveLength(1);
    const draftEditedHere = planImport([sq("b", "COOK", { version: 2 })], [local("b", { status: "draft", editedHere: true })], [BOH]);
    expect(draftEditedHere.conflicts).toHaveLength(1);
  });

  it("imports a shift Square returned twice (across result pages) only once", () => {
    const plan = planImport([sq("a", "COOK"), sq("a", "COOK")], [], [BOH]);
    expect(plan.insert).toHaveLength(1);
  });

  it("skips shifts deleted in Square", () => {
    const plan = planImport([sq("z", "COOK", { deleted: true })], [], [BOH]);
    expect(plan.insert).toEqual([]);
    expect(plan.skipped[0].reason).toMatch(/deleted/);
  });
});

describe("planImport — same version, app copy differs", () => {
  const content = (over: Partial<NonNullable<LocalShift["content"]>> = {}) => ({
    employeeId: "priya",
    jobId: "BARISTA",
    startAt: "2026-10-26T13:00:00.000Z",
    endAt: "2026-10-26T21:00:00.000Z",
    note: null,
    deleted: false,
    ...over,
  });
  const known = new Set(["priya", "ana"]);

  it("reports a person removed in the app as keptHere, not unchanged", () => {
    const plan = planImport(
      [sq("a", "BARISTA", { who: "priya", published: true })],
      [local("a", { status: "edited_after_publish", editedHere: true, content: content({ employeeId: null }) })],
      [FOH],
      known,
    );
    expect(plan.unchanged).toBe(0);
    expect(plan.keptHere).toEqual([{ squareShiftId: "a", localId: "local-a" }]);
    expect(plan.update).toEqual([]);
  });

  it("counts a matching row as unchanged", () => {
    const plan = planImport([sq("a", "BARISTA", { who: "priya", published: true })], [local("a", { content: content() })], [FOH], known);
    expect(plan.unchanged).toBe(1);
    expect(plan.keptHere).toEqual([]);
  });

  it("treats someone not on the roster as the open shift the app stored", () => {
    const plan = planImport(
      [sq("a", "BARISTA", { who: "stranger", published: true })],
      [local("a", { content: content({ employeeId: null }) })],
      [FOH],
      known,
    );
    expect(plan.unchanged).toBe(1);
  });

  it("flags a time change and a soft-delete made in the app", () => {
    const plan = planImport(
      [sq("a", "BARISTA", { who: "priya", published: true }), sq("b", "BARISTA", { who: "priya", published: true })],
      [
        local("a", { editedHere: true, content: content({ endAt: "2026-10-26T22:00:00.000Z" }) }),
        local("b", { editedHere: true, content: content({ deleted: true }) }),
      ],
      [FOH],
      known,
    );
    expect(plan.keptHere.map((k) => k.squareShiftId)).toEqual(["a", "b"]);
  });
});

describe("planImport — same version, same content, wrong status here", () => {
  const content = {
    employeeId: "priya",
    jobId: "BARISTA",
    startAt: "2026-10-26T13:00:00.000Z",
    endAt: "2026-10-26T21:00:00.000Z",
    note: null,
    deleted: false,
  };
  const known = new Set(["priya"]);

  it("sets the status from Square and touches nothing else", () => {
    const plan = planImport(
      [sq("a", "BARISTA", { who: "priya", published: true })],
      [local("a", { status: "edited_after_publish", content })],
      [FOH],
      known,
    );
    expect(plan.heal).toEqual([{ squareShiftId: "a", localId: "local-a", status: "published" }]);
    expect(plan).toMatchObject({ update: [], keptHere: [], unchanged: 0 });
  });

  it("marks a shift published here as changed when Square holds an unpublished draft with the same content", () => {
    const d = { ...content, endAt: "2026-10-26T22:00:00.000Z" };
    const plan = planImport(
      [sq("a", "BARISTA", { who: "priya", published: true, draftDiffers: true })],
      [local("a", { status: "published", content: d })],
      [FOH],
      known,
    );
    expect(plan.heal).toEqual([{ squareShiftId: "a", localId: "local-a", status: "edited_after_publish" }]);
  });

  it("leaves a shift alone when the app's copy differs: that is the manager's call", () => {
    const plan = planImport(
      [sq("a", "BARISTA", { who: "priya", published: true })],
      [local("a", { status: "edited_after_publish", editedHere: true, content: { ...content, employeeId: null } })],
      [FOH],
      known,
    );
    expect(plan.heal).toEqual([]);
    expect(plan.keptHere).toHaveLength(1);
  });
});

describe("planImport — same version, app copy differs, never edited in the app", () => {
  const content = {
    employeeId: "priya",
    jobId: "BARISTA",
    startAt: "2026-10-26T13:00:00.000Z",
    endAt: "2026-10-26T20:00:00.000Z", // older content: Square now ends at 21:00
    note: null,
    deleted: false,
  };
  const known = new Set(["priya"]);

  it("takes Square's copy instead of keeping the app's", () => {
    const plan = planImport(
      [sq("a", "BARISTA", { who: "priya", version: 6, published: true })],
      [local("a", { squareVersion: 6, status: "edited_after_publish", editedHere: false, content })],
      [FOH],
      known,
    );
    expect(plan.keptHere).toEqual([]);
    expect(plan.update.map((u) => [u.localId, u.version, u.endAt, u.status])).toEqual([["local-a", 6, "2026-10-26T21:00:00Z", "published"]]);
  });

  it("still keeps the same difference when the app did edit the row", () => {
    const plan = planImport(
      [sq("a", "BARISTA", { who: "priya", version: 6, published: true })],
      [local("a", { squareVersion: 6, status: "edited_after_publish", editedHere: true, content })],
      [FOH],
      known,
    );
    expect(plan.update).toEqual([]);
    expect(plan.keptHere).toHaveLength(1);
  });

  it("keeps a delete made in the app (it waits for publish)", () => {
    const gone = { ...content, endAt: "2026-10-26T21:00:00.000Z", deleted: true };
    const appDelete = planImport([sq("a", "BARISTA", { who: "priya", version: 6, published: true })], [local("a", { squareVersion: 6, editedHere: true, content: gone })], [FOH], known);
    expect(appDelete.keptHere).toHaveLength(1); // a delete made in the app waits for publish
  });
});

describe("planImport — shift moved to this location or week in Square", () => {
  // what the app's row says when it matches sq(id, "COOK", { who: "bo" }) field by field
  const sameContent = { employeeId: "bo", jobId: "COOK", startAt: "2026-10-26T13:00:00Z", endAt: "2026-10-26T21:00:00Z", note: null, deleted: false };

  it("moves a row never edited here, even though its status came over as 'changed since publish'", () => {
    const remote = { ...sq("F279", "COOK", { who: "bo", version: 10, published: true }) };
    remote.published_shift_details = { ...remote.published_shift_details!, notes: "Priya shadow shift @Aves" };
    remote.draft_shift_details = remote.published_shift_details;
    const plan = planImport([remote], [local("F279", { squareVersion: 9, status: "edited_after_publish", editedHere: false, content: sameContent, elsewhere: true })], [BOH]);
    expect(plan.insert).toEqual([]); // the duplicate insert that failed the whole week
    expect(plan.update.map((u) => [u.localId, u.version, u.areaId, u.note, u.status])).toEqual([
      ["local-F279", 10, 2, "Priya shadow shift @Aves", "published"],
    ]);
    expect(plan.moved).toEqual(["F279"]);
    expect(plan.conflicts).toEqual([]);
  });

  it("keeps a real unpublished edit where it is and reports it — no insert, no update", () => {
    const edited = { ...sameContent, endAt: "2026-10-26T23:00:00Z" }; // changed here, never published
    const plan = planImport(
      [sq("F279", "COOK", { who: "bo", version: 10, published: true })],
      [local("F279", { squareVersion: 9, status: "edited_after_publish", editedHere: true, content: edited, elsewhere: true })],
      [BOH],
    );
    expect(plan.insert).toEqual([]);
    expect(plan.update).toEqual([]);
    expect(plan.moved).toEqual([]);
    expect(plan.conflicts.map((c) => c.squareShiftId)).toEqual(["F279"]);
    expect(plan.conflicts[0].reason).toMatch(/moved to this location or week in Square/);
  });

  it("moves a published row even when the version matches (its place is wrong whatever the version says)", () => {
    const plan = planImport(
      [sq("F279", "COOK", { who: "bo", version: 3, published: true })],
      [local("F279", { squareVersion: 3, status: "published", content: sameContent, elsewhere: true })],
      [BOH],
    );
    expect(plan.moved).toEqual(["F279"]);
    expect(plan.unchanged).toBe(0);
  });

  it("moves a row edited here when the edit already matches Square (nothing is owed)", () => {
    const plan = planImport(
      [sq("F279", "COOK", { who: "bo", version: 10, published: true })],
      [local("F279", { squareVersion: 9, status: "edited_after_publish", editedHere: true, content: sameContent, elsewhere: true })],
      [BOH],
    );
    expect(plan.moved).toEqual(["F279"]);
  });

  it("a row that did not move still conflicts when it was really edited here", () => {
    const plan = planImport(
      [sq("a", "COOK", { version: 4 })],
      [local("a", { squareVersion: 3, status: "edited_after_publish", editedHere: true })],
      [BOH],
    );
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.moved).toEqual([]);
  });
});

describe("planImport — 'changed since publish' copied from Square is not an app edit", () => {
  it("updates a row imported as 'changed since publish' and never touched, once Square publishes it", () => {
    const plan = planImport(
      [sq("a", "COOK", { version: 7, published: true })],
      [local("a", { squareVersion: 5, status: "edited_after_publish", editedHere: false })],
      [BOH],
    );
    expect(plan.conflicts).toEqual([]);
    expect(plan.update.map((u) => [u.localId, u.version, u.status])).toEqual([["local-a", 7, "published"]]);
  });

  it("keeps a real app edit made after that import as a conflict", () => {
    const plan = planImport(
      [sq("a", "COOK", { version: 7, published: true })],
      [local("a", { squareVersion: 5, status: "edited_after_publish", editedHere: true })],
      [BOH],
    );
    expect(plan.update).toEqual([]);
    expect(plan.conflicts).toHaveLength(1);
  });

  it("keeps an edited draft as a conflict (unchanged rule)", () => {
    const plan = planImport([sq("b", "COOK", { version: 2 })], [local("b", { status: "draft", editedHere: true })], [BOH]);
    expect(plan.conflicts).toHaveLength(1);
  });
});

describe("planVanished — shifts deleted in Square", () => {
  const row = (id: string, sq: string, o: { deleted?: boolean; editedHere?: boolean } = {}) => ({
    id,
    squareShiftId: sq,
    deleted: o.deleted ?? false,
    editedHere: o.editedHere ?? false,
  });

  it("re-checks only shifts Square's search did not return", () => {
    const plan = planVanished([row("a", "SA"), row("b", "SB")], new Set(["SA"]), new Set());
    expect(plan.toCheck).toEqual(["SB"]);
    expect(plan).toMatchObject({ purge: [], removed: [], unlink: [] }); // nothing confirmed gone yet
  });

  it("keeps a shift edited in the app as a draft to recreate", () => {
    const plan = planVanished([row("a", "SA", { editedHere: true })], new Set(), new Set(["SA"]));
    expect(plan).toMatchObject({ unlink: ["a"], removed: [], purge: [] });
  });

  it("removes a shift nobody edited in the app: Square is right", () => {
    const plan = planVanished([row("cabby", "ETZ1GX30S6MVH")], new Set(), new Set(["ETZ1GX30S6MVH"]));
    expect(plan).toMatchObject({ removed: ["cabby"], unlink: [], purge: [] });
  });

  it("clears a shift deleted in the app and gone from Square (the delete is done)", () => {
    const plan = planVanished([row("sloan", "WV55", { deleted: true, editedHere: true })], new Set(), new Set(["WV55"]));
    expect(plan).toMatchObject({ purge: ["sloan"], removed: [], unlink: [] });
  });

  it("leaves a shift alone when search missed it but Square still has it (search lag)", () => {
    const plan = planVanished([row("a", "SA", { editedHere: true }), row("b", "SB")], new Set(), new Set());
    expect(plan).toMatchObject({ purge: [], removed: [], unlink: [] });
  });

  it("matches the Nov 23 case: 7 edited kept, 8 unedited removed, 1 cleared", () => {
    const local = [
      row("sloan", "WV55", { deleted: true }),
      ...Array.from({ length: 15 }, (_, i) => row(`s${i}`, `SQ${i}`, { editedHere: i < 7 })),
    ];
    const plan = planVanished(local, new Set(), new Set(local.map((l) => l.squareShiftId)));
    expect(plan.unlink).toHaveLength(7);
    expect(plan.removed).toHaveLength(8);
    expect(plan.purge).toEqual(["sloan"]);
  });
});
