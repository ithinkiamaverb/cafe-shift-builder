import { describe, expect, it } from "vitest";
import { STAFF_VIEW_LABEL, staffView, summarizeStaffView, type StaffViewShift } from "@/lib/staff-view";

const pub: StaffViewShift = { status: "published", squareShiftId: "SQ1" };
const changed: StaffViewShift = { status: "edited_after_publish", squareShiftId: "SQ2" };
const squareDraft: StaffViewShift = { status: "draft", squareShiftId: "SQ3" };
const notSent: StaffViewShift = { status: "draft", squareShiftId: null };

describe("staffView", () => {
  it("names what staff see for each kind of shift", () => {
    expect([pub, changed, squareDraft, notSent].map(staffView)).toEqual([
      "shown",
      "old_version",
      "square_draft",
      "not_sent",
    ]);
  });

  it("puts a word on every shift that is not published, and none on a published one", () => {
    expect(STAFF_VIEW_LABEL[staffView(pub)]).toBeNull();
    expect(STAFF_VIEW_LABEL[staffView(changed)]?.word).toBe("changed — staff see the old one");
    expect(STAFF_VIEW_LABEL[staffView(squareDraft)]?.word).toBe("Square draft");
    expect(STAFF_VIEW_LABEL[staffView(notSent)]?.word).toBe("not sent");
  });
});

describe("summarizeStaffView", () => {
  it("says all are seen when every shift is published and nothing waits to be removed", () => {
    const s = summarizeStaffView(Array(39).fill(pub));
    expect(s.headline).toBe("Staff see all 39 shifts as shown");
    expect(s.allSeen).toBe(true);
    expect(s.details).toEqual([]);
  });

  it("counts each kind the sample Kitchen week held (42 unlabeled Square drafts beside 43 others)", () => {
    const s = summarizeStaffView([...Array(40).fill(pub), ...Array(3).fill(changed), ...Array(42).fill(squareDraft)]);
    expect(s.headline).toBe("Staff see 40 of 85 shifts as shown");
    expect(s.details).toEqual(["3 changed — staff see the old version", "42 Square drafts staff cannot see"]);
    expect(s.allSeen).toBe(false);
  });

  it("a shift removed here and still in Square means staff do not see the week as shown", () => {
    const s = summarizeStaffView([pub, pub], 1);
    expect(s.headline).toBe("Staff see all 2 shifts as shown");
    expect(s.allSeen).toBe(false);
    expect(s.details).toEqual(["1 removed here, still in Square until you publish"]);
  });

  it("uses the singular for one", () => {
    const s = summarizeStaffView([notSent, squareDraft]);
    expect(s.headline).toBe("Staff see 0 of 2 shifts as shown");
    expect(s.details).toEqual(["1 Square draft staff cannot see", "1 not sent"]);
    expect(summarizeStaffView([pub]).headline).toBe("Staff see all 1 shift as shown");
  });
});
