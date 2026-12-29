import type { ShiftStatus } from "@/db/schema";

export type ShiftEvent =
  /** a manager or app feature changed the person, time, job, break or note (edit, Fill, auto-fill) */
  | { type: "edited_here" }
  /** a shift Square knows about was soft-deleted here; the next publish removes it */
  | { type: "deleted_here" }
  /** Square accepted this shift in a publish */
  | { type: "publish_accepted" }
  | { type: "gone_from_square" }
  | { type: "pulled_from_square"; squareStatus: ShiftStatus };

export type TableEvent = Exclude<ShiftEvent["type"], "pulled_from_square">;

export const SHIFT_STATUSES: ShiftStatus[] = ["draft", "published", "edited_after_publish"];

/** A shift created here starts as a draft. */
export const NEW_SHIFT_STATUS: ShiftStatus = "draft";

/** Every allowed move. A row is a status; a column is an event; the cell is the next status. */
export const SHIFT_TRANSITIONS: Record<ShiftStatus, Record<TableEvent, ShiftStatus>> = {
  draft: {
    edited_here: "draft",
    deleted_here: "edited_after_publish",
    publish_accepted: "published",
    gone_from_square: "draft",
  },
  published: {
    edited_here: "edited_after_publish",
    deleted_here: "edited_after_publish",
    publish_accepted: "published",
    gone_from_square: "draft",
  },
  edited_after_publish: {
    edited_here: "edited_after_publish",
    deleted_here: "edited_after_publish",
    publish_accepted: "published",
    gone_from_square: "draft",
  },
};

export function nextShiftStatus(current: ShiftStatus, event: ShiftEvent): ShiftStatus {
  if (event.type === "pulled_from_square") return event.squareStatus;
  return SHIFT_TRANSITIONS[current][event.type];
}

/**
 * What a Square shift's own state means here: no published copy → draft;
 * a draft that differs from the published copy → edited_after_publish.
 */
export function statusFromSquare(hasPublished: boolean, draftMatchesPublished: boolean): ShiftStatus {
  if (!hasPublished) return "draft";
  return draftMatchesPublished ? "published" : "edited_after_publish";
}
