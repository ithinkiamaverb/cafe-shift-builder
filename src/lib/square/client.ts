
import { demoFetch } from "./demo";

export type SquareEnv = "demo" | "sandbox" | "production";

const BASE_URLS: Record<SquareEnv, string> = {
  demo: "https://square.invalid", // never called: demo requests are answered in memory
  sandbox: "https://connect.squareupsandbox.com",
  production: "https://connect.squareup.com",
};

export class SquareApiError extends Error {
  constructor(
    public status: number,
    public errors: Array<{ category?: string; code?: string; detail?: string; field?: string }>,
    public path: string,
  ) {
    super(
      `Square API ${status} on ${path}: ${errors.map((e) => `${e.code ?? "?"} ${e.detail ?? ""}`).join("; ") || "unknown error"}`,
    );
    this.name = "SquareApiError";
  }
}

export interface SquareClientOptions {
  env?: SquareEnv;
  token?: string;
  apiVersion?: string;
  maxRetries?: number;
  fetchImpl?: typeof fetch; // injectable for tests
}

export function resolveSquareConfig(opts: SquareClientOptions = {}) {
  const env = (opts.env ?? process.env.SQUARE_ENV ?? "demo") as SquareEnv;
  const token =
    opts.token ??
    (env === "demo" ? "demo" : env === "sandbox"
      ? process.env.SQUARE_SANDBOX_TOKEN
      : process.env.SQUARE_PRODUCTION_TOKEN);
  const apiVersion = opts.apiVersion ?? process.env.SQUARE_API_VERSION ?? "2025-05-21";
  if (!token) {
    throw new Error(
      `Missing Square token for env "${env}". Set ${env === "sandbox" ? "SQUARE_SANDBOX_TOKEN" : "SQUARE_PRODUCTION_TOKEN"} in .env`,
    );
  }
  return { env, token, apiVersion };
}

export class SquareClient {
  readonly env: SquareEnv;
  private token: string;
  private apiVersion: string;
  private maxRetries: number;
  private fetchImpl: typeof fetch;

  constructor(opts: SquareClientOptions = {}) {
    const cfg = resolveSquareConfig(opts);
    this.env = cfg.env;
    this.token = cfg.token;
    this.apiVersion = cfg.apiVersion;
    this.maxRetries = opts.maxRetries ?? 5;
    this.fetchImpl = opts.fetchImpl ?? (cfg.env === "demo" ? demoFetch : fetch);
  }

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    query?: Record<string, string | undefined>,
  ): Promise<T> {
    const url = new URL(path, BASE_URLS[this.env]);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, v);
    }

    let attempt = 0;
    for (;;) {
      const res = await this.fetchImpl(url.toString(), {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Square-Version": this.apiVersion,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });

      if (res.ok) {
        return (await res.json().catch(() => ({}))) as T;
      }

      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < this.maxRetries) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const backoffMs = retryAfter
          ? retryAfter * 1000
          : Math.min(30_000, 500 * 2 ** attempt) + Math.random() * 250;
        await new Promise((r) => setTimeout(r, backoffMs));
        attempt++;
        continue;
      }

      const payload = (await res.json().catch(() => ({}))) as { errors?: SquareApiError["errors"] };
      throw new SquareApiError(res.status, payload.errors ?? [], path);
    }
  }

  // ---- Locations -----------------------------------------------------------
  listLocations() {
    return this.request<{ locations?: SquareLocation[] }>("GET", "/v2/locations");
  }

  // ---- Team ----------------------------------------------------------------
  async listTeamMembers(): Promise<SquareTeamMember[]> {
    const members: SquareTeamMember[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.request<{ team_members?: SquareTeamMember[]; cursor?: string }>(
        "POST",
        "/v2/team-members/search",
        { query: {}, limit: 200, cursor },
      );
      members.push(...(res.team_members ?? []));
      cursor = res.cursor;
    } while (cursor);
    return members;
  }

  async listJobs(): Promise<SquareJob[]> {
    const all: SquareJob[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.request<{ jobs?: SquareJob[]; cursor?: string }>(
        "GET",
        "/v2/team-members/jobs",
        undefined,
        { cursor },
      );
      all.push(...(res.jobs ?? []));
      cursor = res.cursor;
    } while (cursor);
    return all;
  }

  getWageSetting(teamMemberId: string) {
    return this.request<{ wage_setting?: SquareWageSetting }>(
      "GET",
      `/v2/team-members/${teamMemberId}/wage-setting`,
    );
  }

  /**
   * Update a team member's location assignment in Square. EXPLICIT_LOCATIONS
   * with a list, or ALL_CURRENT_AND_FUTURE_LOCATIONS for every location.
   * Returns the updated team member. This is the only write the app makes to
   * the Square roster (everything else syncs read-only).
   */
  async updateTeamMemberLocations(
    teamMemberId: string,
    assignment:
      | { assignmentType: "ALL_CURRENT_AND_FUTURE_LOCATIONS" }
      | { assignmentType: "EXPLICIT_LOCATIONS"; locationIds: string[] },
  ): Promise<SquareTeamMember> {
    const assigned_locations =
      assignment.assignmentType === "ALL_CURRENT_AND_FUTURE_LOCATIONS"
        ? { assignment_type: "ALL_CURRENT_AND_FUTURE_LOCATIONS" }
        : { assignment_type: "EXPLICIT_LOCATIONS", location_ids: assignment.locationIds };
    const res = await this.request<{ team_member?: SquareTeamMember }>(
      "PUT",
      `/v2/team-members/${teamMemberId}`,
      { team_member: { assigned_locations } },
    );
    if (!res.team_member) throw new Error("Square returned no team_member on update");
    return res.team_member;
  }

  // ---- Orders: daily net sales (for last-week labor % comps) ----------------
  /**
   * Net sales (cents) for one location between two instants: sum of COMPLETED
   * orders' totals minus tax and tip. Approximation good enough for a labor %
   * comp; refunds after the fact are ignored.
   */
  async getNetSales(locationId: string, startAtIso: string, endAtIso: string): Promise<number> {
    let net = 0;
    let cursor: string | undefined;
    do {
      const res = await this.request<{
        orders?: Array<{
          state?: string;
          total_money?: { amount?: number };
          total_tax_money?: { amount?: number };
          total_tip_money?: { amount?: number };
        }>;
        cursor?: string;
      }>("POST", "/v2/orders/search", {
        location_ids: [locationId],
        limit: 500,
        cursor,
        query: {
          filter: {
            state_filter: { states: ["COMPLETED"] },
            date_time_filter: { closed_at: { start_at: startAtIso, end_at: endAtIso } },
          },
          sort: { sort_field: "CLOSED_AT" },
        },
      });
      for (const o of res.orders ?? []) {
        net +=
          (o.total_money?.amount ?? 0) -
          (o.total_tax_money?.amount ?? 0) -
          (o.total_tip_money?.amount ?? 0);
      }
      cursor = res.cursor;
    } while (cursor);
    return net;
  }

  async searchTimecards(
    locationId: string,
    startAtIso: string,
    endAtIso: string,
  ): Promise<SquareTimecard[]> {
    const out: SquareTimecard[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.request<{ timecards?: SquareTimecard[]; cursor?: string }>(
        "POST",
        "/v2/labor/timecards/search",
        {
          query: {
            filter: {
              location_ids: [locationId],
              status: "CLOSED",
              start: { start_at: startAtIso, end_at: endAtIso },
            },
          },
          limit: 200,
          cursor,
        },
      );
      out.push(...(res.timecards ?? []));
      cursor = res.cursor;
    } while (cursor);
    return out;
  }

  createScheduledShift(draft: SquareDraftShiftDetails, idempotencyKey: string) {
    return this.request<{ scheduled_shift?: SquareScheduledShift }>(
      "POST",
      "/v2/labor/scheduled-shifts",
      { idempotency_key: idempotencyKey, scheduled_shift: { draft_shift_details: draft } },
    );
  }

  updateScheduledShift(id: string, shift: Partial<SquareScheduledShift>) {
    return this.request<{ scheduled_shift?: SquareScheduledShift }>(
      "PUT",
      `/v2/labor/scheduled-shifts/${id}`,
      { scheduled_shift: shift },
    );
  }

  retrieveScheduledShift(id: string) {
    return this.request<{ scheduled_shift?: SquareScheduledShift }>(
      "GET",
      `/v2/labor/scheduled-shifts/${id}`,
    );
  }

  bulkPublishScheduledShifts(
    shifts: string[] | Array<{ id: string; version?: number | null }>,
    audience: "ALL" | "AFFECTED" | "NONE" = "AFFECTED",
  ) {
    const scheduled_shifts: Record<string, { version?: number }> = {};
    for (const s of shifts) {
      if (typeof s === "string") scheduled_shifts[s] = {};
      else scheduled_shifts[s.id] = s.version == null ? {} : { version: s.version };
    }
    return this.request<{
      responses?: Record<string, { scheduled_shift?: SquareScheduledShift; errors?: SquareApiError["errors"] }>;
    }>("POST", "/v2/labor/scheduled-shifts/bulk-publish", {
      scheduled_shifts,
      scheduled_shift_notification_audience: audience,
    });
  }

  async searchScheduledShifts(filter: {
    locationIds?: string[];
    teamMemberIds?: string[];
    startAtMin?: string;
    startAtMax?: string;
  }): Promise<SquareScheduledShift[]> {
    const out: SquareScheduledShift[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.request<{ scheduled_shifts?: SquareScheduledShift[]; cursor?: string }>(
        "POST",
        "/v2/labor/scheduled-shifts/search",
        {
          query: {
            filter: {
              location_ids: filter.locationIds,
              team_member_ids: filter.teamMemberIds,
              start: filter.startAtMin
                ? { start_at: filter.startAtMin, end_at: filter.startAtMax }
                : undefined,
            },
          },
          limit: 50,
          cursor,
        },
      );
      out.push(...(res.scheduled_shifts ?? []));
      cursor = res.cursor;
    } while (cursor);
    const seen = new Set<string>();
    return out.filter((s) => (s.id ? (seen.has(s.id) ? false : (seen.add(s.id), true)) : true));
  }
}

// ---- Minimal Square types we consume ---------------------------------------

export interface SquareLocation {
  id: string;
  name?: string;
  timezone?: string;
  status?: string;
  coordinates?: { latitude?: number; longitude?: number };
}

export interface SquareTeamMember {
  id: string;
  given_name?: string;
  family_name?: string;
  email_address?: string;
  phone_number?: string;
  status?: "ACTIVE" | "INACTIVE";
  is_owner?: boolean;
  assigned_locations?: { assignment_type?: string; location_ids?: string[] };
}

export interface SquareJob {
  id: string;
  title?: string;
  is_tip_eligible?: boolean;
}

export interface SquareWageSetting {
  team_member_id?: string;
  job_assignments?: Array<{
    job_id?: string;
    job_title?: string;
    pay_type?: "HOURLY" | "SALARY" | "NONE";
    hourly_rate?: { amount?: number; currency?: string };
  }>;
}

export interface SquareTimecard {
  id?: string;
  team_member_id?: string;
  location_id?: string;
  start_at?: string;
  end_at?: string;
  status?: "OPEN" | "CLOSED";
  wage?: { title?: string; hourly_rate?: { amount?: number; currency?: string } };
  breaks?: Array<{ start_at?: string; end_at?: string; is_paid?: boolean }>;
}

export interface SquareDraftShiftDetails {
  team_member_id?: string;
  location_id: string;
  job_id: string;
  start_at: string; // RFC 3339
  end_at: string;
  notes?: string;
  is_deleted?: boolean;
}

export interface SquareScheduledShift {
  id?: string;
  version?: number;
  draft_shift_details?: SquareDraftShiftDetails;
  published_shift_details?: SquareDraftShiftDetails;
}
