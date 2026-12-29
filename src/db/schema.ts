import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  date,
  doublePrecision,
  jsonb,
  serial,
  uuid,
  uniqueIndex,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";

// ---------------------------------------------------------------------------
// Square-mirrored tables (Square is source of truth; sync overwrites these,
// except columns marked app-native)
// ---------------------------------------------------------------------------

export const locations = pgTable("locations", {
  id: text("id").primaryKey(), // square_location_id
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("America/Denver"),
  status: text("status").notNull().default("ACTIVE"),
  latitude: doublePrecision("latitude"), // from Square; powers weather
  longitude: doublePrecision("longitude"),
  // app-native: target labor % for day-header coloring (never overwritten by sync)
  targetLaborPct: integer("target_labor_pct"),
  syncedAt: timestamp("synced_at", { withTimezone: true }),
});

export const jobs = pgTable("jobs", {
  id: text("id").primaryKey(), // square_job_id
  title: text("title").notNull(),
  isTipEligible: boolean("is_tip_eligible").default(false),
  // app-native: color used to render shifts for this role
  color: text("color").notNull().default("#6366f1"),
  syncedAt: timestamp("synced_at", { withTimezone: true }),
});

export const employees = pgTable("employees", {
  id: text("id").primaryKey(), // square_team_member_id
  givenName: text("given_name"),
  familyName: text("family_name"),
  displayName: text("display_name").notNull(),
  email: text("email"),
  phone: text("phone"),
  status: text("status").notNull().default("ACTIVE"), // ACTIVE | INACTIVE
  isOwner: boolean("is_owner").default(false),
  assignedLocationIds: jsonb("assigned_location_ids").$type<string[]>().default([]),
  // Square assignment_type: "ALL_CURRENT_AND_FUTURE_LOCATIONS" | "EXPLICIT_LOCATIONS" | null
  assignmentType: text("assignment_type"),
  // app-native fields (never overwritten by sync):
  maxHoursPerWeek: integer("max_hours_per_week"),
  minHoursPerWeek: integer("min_hours_per_week"),
  preferredHoursPerWeek: integer("preferred_hours_per_week"),
  freeTags: jsonb("free_tags").$type<string[]>().default([]), // "opener", "keyholder", ...
  needsTagging: boolean("needs_tagging").notNull().default(true),
  syncedAt: timestamp("synced_at", { withTimezone: true }),
});

export const employeeJobs = pgTable(
  "employee_jobs",
  {
    id: serial("id").primaryKey(),
    employeeId: text("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    squareJobId: text("square_job_id").notNull(),
    jobTitle: text("job_title").notNull(),
    hourlyRateCents: integer("hourly_rate_cents"),
    currency: text("currency").default("USD"),
  },
  (t) => [uniqueIndex("employee_jobs_unique").on(t.employeeId, t.squareJobId)],
);

// ---------------------------------------------------------------------------
// App-native tables
// ---------------------------------------------------------------------------

export const workAreas = pgTable("work_areas", {
  id: serial("id").primaryKey(),
  locationId: text("location_id")
    .notNull()
    .references(() => locations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  defaultSquareJobId: text("default_square_job_id"),
  color: text("color").notNull().default("#0ea5e9"),
  weeklyBudgetCents: integer("weekly_budget_cents"), // optional M6 budget target
  squareJobIds: jsonb("square_job_ids").$type<string[] | null>(),
  // minimum people who must be available each day; null = DEFAULT_MIN_COVERAGE (lib/coverage)
  minCoverage: integer("min_coverage"),
  sortOrder: integer("sort_order").notNull().default(0),
  archived: boolean("archived").notNull().default(false),
});

export const employeeTags = pgTable(
  "employee_tags",
  {
    employeeId: text("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    workAreaId: integer("work_area_id")
      .notNull()
      .references(() => workAreas.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.workAreaId] })],
);

export const schedules = pgTable(
  "schedules",
  {
    id: serial("id").primaryKey(),
    locationId: text("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    workAreaId: integer("work_area_id")
      .notNull()
      .references(() => workAreas.id, { onDelete: "cascade" }),
    weekStart: date("week_start").notNull(), // Monday, in location-local terms
    // role slots not needed this week: "<slotId>|<YYYY-MM-DD>"
    skippedSlots: jsonb("skipped_slots").$type<string[]>().notNull().default([]),
  },
  (t) => [uniqueIndex("schedules_unique").on(t.locationId, t.workAreaId, t.weekStart)],
);

export type ShiftStatus = "draft" | "published" | "edited_after_publish";

export const shifts = pgTable(
  "shifts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scheduleId: integer("schedule_id")
      .notNull()
      .references(() => schedules.id, { onDelete: "cascade" }),
    employeeId: text("employee_id").references(() => employees.id, {
      onDelete: "set null",
    }), // null = open shift
    squareJobId: text("square_job_id").notNull(),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(), // UTC
    endAt: timestamp("end_at", { withTimezone: true }).notNull(), // UTC
    breakMin: integer("break_min").notNull().default(0),
    note: text("note"),
    status: text("status").$type<ShiftStatus>().notNull().default("draft"),
    squareShiftId: text("square_shift_id"),
    // the role slot this shift fills (null = an ordinary shift)
    slotId: integer("slot_id").references(() => slots.id, { onDelete: "set null" }),
    squareVersion: integer("square_version"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    deleted: boolean("deleted").notNull().default(false), // soft-delete for published shifts pending republish
    warnings: jsonb("warnings").$type<unknown[]>().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Who made the write now being saved, and when: every writer sets both with
    // stamp() (lib/shift-history.ts). The shift_history trigger copies the name into the
    // history row; a write that did not stamp is recorded with no name.
    changedBy: text("changed_by"),
    changedAt: timestamp("changed_at", { withTimezone: true }),
  },
  (t) => [
    index("shifts_schedule_idx").on(t.scheduleId),
    index("shifts_employee_idx").on(t.employeeId, t.startAt),
    index("shifts_slot_idx").on(t.slotId),
    // one local row per Square shift — an import must never duplicate one
    uniqueIndex("shifts_square_shift_unique").on(t.squareShiftId).where(sql`square_shift_id is not null`),
  ],
);

export const shiftHistory = pgTable(
  "shift_history",
  {
    id: serial("id").primaryKey(),
    shiftId: uuid("shift_id").notNull(),
    scheduleId: integer("schedule_id"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actor: text("actor"), // null = the write did not say who (changed outside the app's own screens)
    action: text("action").$type<"created" | "changed" | "deleted">().notNull(),
    before: jsonb("before").$type<ShiftSnapshot | null>(),
    after: jsonb("after").$type<ShiftSnapshot | null>(),
    changed: jsonb("changed").$type<string[]>().notNull().default([]),
  },
  (t) => [index("shift_history_shift_idx").on(t.shiftId, t.at), index("shift_history_schedule_idx").on(t.scheduleId, t.at)],
);

/** A shift as the history trigger stores it (snake_case: it is built in SQL). */
export interface ShiftSnapshot {
  employee_id: string | null;
  employee_name: string | null;
  square_job_id: string;
  start_at: string;
  end_at: string;
  break_min: number;
  note: string | null;
  status: ShiftStatus;
  deleted: boolean;
  schedule_id: number;
  square_shift_id: string | null;
}


export const positions = pgTable("positions", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  color: text("color").notNull().default("#6366f1"),
  sortOrder: integer("sort_order").notNull().default(0),
  archived: boolean("archived").notNull().default(false),
});

export const employeePositions = pgTable(
  "employee_positions",
  {
    employeeId: text("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    positionId: integer("position_id")
      .notNull()
      .references(() => positions.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.positionId] })],
);

export type DayType = "weekday" | "weekend";

export const slots = pgTable(
  "slots",
  {
    id: serial("id").primaryKey(),
    workAreaId: integer("work_area_id")
      .notNull()
      .references(() => workAreas.id, { onDelete: "cascade" }),
    dayType: text("day_type").$type<DayType>().notNull(),
    positionId: integer("position_id")
      .notNull()
      .references(() => positions.id),
    label: text("label").notNull(), // "Opening Register" — also written to the Square shift note
    startTime: text("start_time").notNull(), // "HH:MM" location-local
    endTime: text("end_time").notNull(),
    breakMin: integer("break_min").notNull().default(0),
    squareJobId: text("square_job_id"), // fallback pay job when the person has none in this area
    daysOfWeek: jsonb("days_of_week").$type<number[] | null>(),
    sortOrder: integer("sort_order").notNull().default(0),
    archived: boolean("archived").notNull().default(false),
  },
  (t) => [index("slots_area_idx").on(t.workAreaId, t.dayType)],
);

export const templates = pgTable("templates", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  locationId: text("location_id").notNull(),
  workAreaId: integer("work_area_id")
    .notNull()
    .references(() => workAreas.id, { onDelete: "cascade" }),
  // [{dow, startTime, endTime, breakMin, squareJobId, employeeId|null, note}]
  shifts: jsonb("shifts").$type<unknown[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});


export const availability = pgTable(
  "availability",
  {
    id: serial("id").primaryKey(),
    employeeId: text("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    // recurring weekly rule: dayOfWeek 0(Sun)–6(Sat) with local times,
    // or a one-off date range when dayOfWeek is null
    dayOfWeek: integer("day_of_week"),
    startDate: date("start_date"),
    endDate: date("end_date"),
    startTime: text("start_time"), // "HH:MM" local; null = all day
    endTime: text("end_time"),
    type: text("type").$type<"available" | "unavailable" | "preferred">().notNull(),
    source: text("source").$type<"scrape" | "manual">().notNull().default("manual"),
    raw: jsonb("raw"),
    hash: text("hash").notNull(), // stable content hash for idempotent upserts
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("availability_hash_unique").on(t.hash)],
);

export const timeOff = pgTable(
  "time_off",
  {
    id: serial("id").primaryKey(),
    employeeId: text("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    startTime: text("start_time"), // null = all day
    endTime: text("end_time"),
    status: text("status").$type<"approved" | "pending" | "declined">().notNull().default("approved"),
    reason: text("reason"),
    source: text("source").$type<"scrape" | "manual">().notNull().default("manual"),
    raw: jsonb("raw"),
    hash: text("hash").notNull(),
    missedRuns: integer("missed_runs").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("time_off_hash_unique").on(t.hash)],
);

export const scrapeSnapshots = pgTable(
  "scrape_snapshots",
  {
    id: serial("id").primaryKey(),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
    timeOffFound: integer("time_off_found").notNull(),
    availabilityPeople: integer("availability_people").notNull(),
    // true when this read was more than 20% short of the last good run: nothing was removed
    shortRead: boolean("short_read").notNull().default(false),
    timeOff: jsonb("time_off").$type<unknown[]>().notNull().default([]),
    availability: jsonb("availability").$type<{ people: string[]; windows: unknown[] }>().notNull(),
  },
  (t) => [index("scrape_snapshots_taken_idx").on(t.takenAt)],
);

export const nameMappings = pgTable("name_mappings", {
  scrapedName: text("scraped_name").primaryKey(),
  employeeId: text("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
});

// ---------------------------------------------------------------------------
// Ops tables
// ---------------------------------------------------------------------------

export const syncRuns = pgTable(
  "sync_runs",
  {
    id: serial("id").primaryKey(),
    kind: text("kind").$type<"square" | "scrape" | "reconcile" | "pull">().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status").$type<"running" | "ok" | "error">().notNull().default("running"),
    summary: jsonb("summary"),
    error: text("error"),
  },
  (t) => [index("sync_runs_kind_idx").on(t.kind, t.startedAt)],
);

export const publishLog = pgTable("publish_log", {
  id: serial("id").primaryKey(),
  managerId: integer("manager_id").references(() => managers.id),
  managerName: text("manager_name"),
  scheduleId: integer("schedule_id"),
  locationId: text("location_id"),
  workAreaId: integer("work_area_id"),
  rangeStart: date("range_start"),
  rangeEnd: date("range_end"),
  shiftCount: integer("shift_count").notNull(), // shifts Square confirmed (published or removed)
  attempted: integer("attempted"),
  // shifts Square refused, or whose read-back did not match; each one is named in `errors`
  failed: integer("failed").notNull().default(0),
  errors: jsonb("errors").$type<string[]>().notNull().default([]),
  audience: text("audience").notNull().default("AFFECTED"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const needRecord = pgTable(
  "need_record",
  {
    id: serial("id").primaryKey(),
    publishLogId: integer("publish_log_id")
      .notNull()
      .references(() => publishLog.id),
    scheduleId: integer("schedule_id").notNull(),
    locationId: text("location_id").notNull(),
    workAreaId: integer("work_area_id").notNull(),
    // copied, not only referenced: a slot can be renamed or archived later
    slotId: integer("slot_id").notNull(),
    slotLabel: text("slot_label").notNull(),
    positionId: integer("position_id").notNull(),
    date: date("date").notNull(),
    startTime: text("start_time").notNull(), // "HH:MM" location-local
    endTime: text("end_time").notNull(),
    needed: boolean("needed").notNull(), // false = the manager skipped this slot on this date
    shiftId: text("shift_id"), // the shift filling it at publish, null = unfilled
    employeeId: text("employee_id"),
    matchKind: text("match_kind").$type<"explicit" | "inferred">(),
    // supply for the slot's hours, among active people at this location with the position skill
    qualified: integer("qualified").notNull(),
    available: integer("available").notNull(), // not out by approved time off or availability
    spare: integer("spare").notNull(), // available and not on another shift then; the person filling this slot counts
    pendingOut: integer("pending_out").notNull(), // spare people with their own time-off request pending
    notSet: integer("not_set").notNull(), // spare people with no availability set in Square
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("need_record_area_date_idx").on(t.workAreaId, t.date),
    index("need_record_publish_idx").on(t.publishLogId),
  ],
);

export const managers = pgTable("managers", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  // null = Google-only login (no password set)
  passwordHash: text("password_hash"),
  // Location scoping: null or [] = admin (sees every location). Otherwise the
  // manager only sees/edits these square_location_ids — enforced server-side.
  locationIds: jsonb("location_ids").$type<string[] | null>(),
  lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  token: text("token").primaryKey(),
  managerId: integer("manager_id")
    .notNull()
    .references(() => managers.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value"),
});

// Day notes/events shown in the builder ("Farmers market", "catering order").
// Per location, visible across all areas.
export const dayNotes = pgTable(
  "day_notes",
  {
    id: serial("id").primaryKey(),
    locationId: text("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    note: text("note").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("day_notes_loc_date_idx").on(t.locationId, t.date)],
);

// Actual worked labor per location-day from the Square Timecards API, cached
// like daily_sales. data = [{employeeId, minutes, costCents}]; a row with an
// empty array means "fetched, nobody clocked in". Powers the builder's
// "last week actuals" row.
export const dailyActuals = pgTable(
  "daily_actuals",
  {
    locationId: text("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    date: date("date").notNull(), // location-local day
    data: jsonb("data")
      .$type<Array<{ employeeId: string; minutes: number; costCents: number }>>()
      .notNull()
      .default([]),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.locationId, t.date] })],
);

// Daily net sales per location, fetched lazily from the Square Orders API and
// cached forever (past days don't change materially). Powers the builder's
// "last week" labor % comparison row.
export const dailySales = pgTable(
  "daily_sales",
  {
    locationId: text("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    date: date("date").notNull(), // location-local day
    netSalesCents: integer("net_sales_cents").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.locationId, t.date] })],
);
