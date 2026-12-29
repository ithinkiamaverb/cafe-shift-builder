import { SquareApiError, type SquareDraftShiftDetails, type SquareScheduledShift } from "./client";

type Stored = { id: string; version: number; draft: SquareDraftShiftDetails; published?: SquareDraftShiftDetails };

export class FakeSquare {
  readonly env = "sandbox" as const;
  shifts = new Map<string, Stored>();
  calls: Array<{ op: string; body?: unknown }> = [];
  /** runs just before each bulk publish is applied — a test uses it to change Square "in between" */
  beforePublish: ((fake: FakeSquare) => void) | null = null;
  /** when set, bulk publish throws this instead of answering */
  failBulkWith: SquareApiError | null = null;
  /** runs on each shift as it is published — a test uses it to make Square show something else */
  onPublish: ((s: Stored) => void) | null = null;
  private n = 0;
  private keys = new Map<string, string>();

  private out(s: Stored): SquareScheduledShift {
    return { id: s.id, version: s.version, draft_shift_details: { ...s.draft }, ...(s.published ? { published_shift_details: { ...s.published } } : {}) };
  }

  /** Put a shift straight into "Square", as if made in Square's own scheduler. */
  seed(id: string, draft: SquareDraftShiftDetails, opts: { published?: boolean; version?: number } = {}) {
    this.shifts.set(id, { id, version: opts.version ?? 1, draft: { ...draft }, published: opts.published ? { ...draft } : undefined });
  }

  async createScheduledShift(draft: SquareDraftShiftDetails, idempotencyKey: string) {
    this.calls.push({ op: "create", body: { draft, idempotencyKey } });
    const existing = this.keys.get(idempotencyKey);
    if (existing) return { scheduled_shift: this.out(this.shifts.get(existing)!) };
    if (draft.job_id === "NO_SUCH_JOB") {
      throw new SquareApiError(400, [{ code: "BAD_REQUEST", detail: "The specified job does not exist" }], "/v2/labor/scheduled-shifts");
    }
    const id = `SQ${++this.n}`;
    this.keys.set(idempotencyKey, id);
    const s: Stored = { id, version: 1, draft: { ...draft } };
    this.shifts.set(id, s);
    return { scheduled_shift: this.out(s) };
  }

  async updateScheduledShift(id: string, shift: Partial<SquareScheduledShift>) {
    this.calls.push({ op: "update", body: { id, shift } });
    const s = this.shifts.get(id);
    if (!s) throw new SquareApiError(404, [{ code: "NOT_FOUND", detail: "Scheduled shift not found" }], `/v2/labor/scheduled-shifts/${id}`);
    if (shift.version !== undefined && shift.version !== s.version) {
      throw new SquareApiError(400, [{ code: "VERSION_MISMATCH", detail: "The version of the resource on the server does not match the version provided with the request." }], `/v2/labor/scheduled-shifts/${id}`);
    }
    s.draft = { ...s.draft, ...(shift.draft_shift_details ?? {}) } as SquareDraftShiftDetails;
    s.version++;
    return { scheduled_shift: this.out(s) };
  }

  async retrieveScheduledShift(id: string) {
    this.calls.push({ op: "retrieve", body: { id } });
    const s = this.shifts.get(id);
    if (!s) throw new SquareApiError(404, [{ code: "NOT_FOUND", detail: "Scheduled shift not found" }], `/v2/labor/scheduled-shifts/${id}`);
    return { scheduled_shift: this.out(s) };
  }

  async bulkPublishScheduledShifts(shifts: string[] | Array<{ id: string; version?: number | null }>, audience = "AFFECTED") {
    this.calls.push({ op: "bulkPublish", body: { shifts, audience } });
    if (this.failBulkWith) throw this.failBulkWith;
    this.beforePublish?.(this);
    const responses: Record<string, { scheduled_shift?: SquareScheduledShift; errors?: SquareApiError["errors"] }> = {};
    for (const item of shifts) {
      const { id, version } = typeof item === "string" ? { id: item, version: undefined } : item;
      const s = this.shifts.get(id);
      if (!s) {
        responses[id] = { errors: [{ code: "NOT_FOUND", detail: "The requested resource could not be found.", field: "id", category: "INVALID_REQUEST_ERROR" }] };
        continue;
      }
      if (version != null && version !== s.version) {
        responses[id] = { errors: [{ code: "VERSION_MISMATCH", detail: "The version of the resource on the server does not match the version provided with the request. Please re-fetch the resource and try again.", field: "version", category: "INVALID_REQUEST_ERROR" }] };
        continue;
      }
      s.version++;
      if (s.draft.is_deleted) {
        responses[id] = { scheduled_shift: { ...this.out(s), published_shift_details: { ...s.draft } } };
        this.shifts.delete(id); // a published delete reads 404 afterwards
        continue;
      }
      s.published = { ...s.draft };
      this.onPublish?.(s);
      responses[id] = { scheduled_shift: this.out(s) };
    }
    return { responses };
  }

  async searchScheduledShifts() {
    return [...this.shifts.values()].map((s) => this.out(s));
  }
}
