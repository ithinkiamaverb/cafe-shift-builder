import { describe, it, expect } from "vitest";
import {
  isAllLocations,
  resolveExplicitAssignment,
  addLocation,
  removeLocation,
  AssignmentError,
} from "@/lib/square/assignment";

const ALL = ["HS", "AV", "KIT"]; // admin manageable set

describe("isAllLocations", () => {
  it("detects the explicit ALL type", () => {
    expect(isAllLocations({ assignmentType: "ALL_CURRENT_AND_FUTURE_LOCATIONS", locationIds: [] })).toBe(true);
  });
  it("treats null type + empty list as all", () => {
    expect(isAllLocations({ assignmentType: null, locationIds: [] })).toBe(true);
  });
  it("explicit ids are not all", () => {
    expect(isAllLocations({ assignmentType: null, locationIds: ["HS"] })).toBe(false);
  });
});

describe("resolveExplicitAssignment", () => {
  it("admin adds a second location to a single-location employee", () => {
    const result = resolveExplicitAssignment({
      current: { assignmentType: "EXPLICIT_LOCATIONS", locationIds: ["HS"] },
      chosen: ["HS", "AV"],
      manageable: ALL,
      isAdmin: true,
    });
    expect(result).toEqual(["AV", "HS"]);
  });

  it("admin removes a location", () => {
    const result = resolveExplicitAssignment({
      current: { assignmentType: "EXPLICIT_LOCATIONS", locationIds: ["HS", "AV"] },
      chosen: ["AV"],
      manageable: ALL,
      isAdmin: true,
    });
    expect(result).toEqual(["AV"]);
  });

  it("a scoped manager cannot strip a location they can't see", () => {
    const result = resolveExplicitAssignment({
      current: { assignmentType: "EXPLICIT_LOCATIONS", locationIds: ["HS", "AV"] },
      chosen: [], // unchecked AV
      manageable: ["AV"],
      isAdmin: false,
    });
    expect(result).toEqual(["HS"]);
  });

  it("a scoped manager can add their location while preserving others", () => {
    const result = resolveExplicitAssignment({
      current: { assignmentType: "EXPLICIT_LOCATIONS", locationIds: ["HS"] },
      chosen: ["AV"],
      manageable: ["AV"],
      isAdmin: false,
    });
    expect(result).toEqual(["AV", "HS"]);
  });

  it("rejects assigning to a location the manager doesn't manage", () => {
    expect(() =>
      resolveExplicitAssignment({
        current: { assignmentType: "EXPLICIT_LOCATIONS", locationIds: ["AV"] },
        chosen: ["HS"], // not in manageable
        manageable: ["AV"],
        isAdmin: false,
      }),
    ).toThrow(AssignmentError);
  });

  it("blocks a scoped manager from narrowing an all-locations employee", () => {
    expect(() =>
      resolveExplicitAssignment({
        current: { assignmentType: "ALL_CURRENT_AND_FUTURE_LOCATIONS", locationIds: [] },
        chosen: ["AV"],
        manageable: ["AV"],
        isAdmin: false,
      }),
    ).toThrow(AssignmentError);
  });

  it("lets an admin narrow an all-locations employee to specifics", () => {
    const result = resolveExplicitAssignment({
      current: { assignmentType: "ALL_CURRENT_AND_FUTURE_LOCATIONS", locationIds: [] },
      chosen: ["HS", "KIT"],
      manageable: ALL,
      isAdmin: true,
    });
    expect(result).toEqual(["HS", "KIT"]);
  });

  it("rejects an empty result", () => {
    expect(() =>
      resolveExplicitAssignment({
        current: { assignmentType: "EXPLICIT_LOCATIONS", locationIds: ["AV"] },
        chosen: [],
        manageable: ALL,
        isAdmin: true,
      }),
    ).toThrow(/at least one location/);
  });
});

describe("addLocation", () => {
  it("adds a new location to a single-location employee", () => {
    expect(addLocation({ assignmentType: "EXPLICIT_LOCATIONS", locationIds: ["HS"] }, "AV")).toEqual([
      "AV",
      "HS",
    ]);
  });
  it("is idempotent when already assigned", () => {
    expect(addLocation({ assignmentType: "EXPLICIT_LOCATIONS", locationIds: ["AV"] }, "AV")).toEqual(["AV"]);
  });
  it("rejects adding to an all-locations employee", () => {
    expect(() =>
      addLocation({ assignmentType: "ALL_CURRENT_AND_FUTURE_LOCATIONS", locationIds: [] }, "AV"),
    ).toThrow(AssignmentError);
  });
});

describe("removeLocation", () => {
  it("removes one of several locations", () => {
    expect(
      removeLocation({ assignmentType: "EXPLICIT_LOCATIONS", locationIds: ["HS", "AV"] }, "AV"),
    ).toEqual(["HS"]);
  });
  it("rejects removing the only location", () => {
    expect(() =>
      removeLocation({ assignmentType: "EXPLICIT_LOCATIONS", locationIds: ["AV"] }, "AV"),
    ).toThrow(/only location/);
  });
  it("rejects removing from an all-locations employee", () => {
    expect(() =>
      removeLocation({ assignmentType: "ALL_CURRENT_AND_FUTURE_LOCATIONS", locationIds: [] }, "AV"),
    ).toThrow(AssignmentError);
  });
});
