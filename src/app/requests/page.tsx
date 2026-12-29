"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Nav from "../ui/Nav";
import { api } from "../ui/api";
import { SQUARE_TIMEOFF_URL } from "@/lib/square/dashboard-urls";
import { alsoOff, alsoOffText, defaultLocation, groupByWeek, weekLabel } from "@/lib/requests-view";

interface Employee {
  id: string;
  displayName: string;
  status: string;
}
interface TimeOffEntry {
  id: number;
  employeeId: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  status: "approved" | "pending" | "declined";
  reason: string | null;
  source: "scrape" | "manual";
  createdAt: string;
}
interface AvailabilityEntry {
  id: number;
  employeeId: string;
  dayOfWeek: number | null;
  startDate: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  type: string;
  source: "scrape" | "manual";
  createdAt: string;
}
interface SyncRun {
  kind: string;
  status: string;
  startedAt: string;
  error: string | null;
  summary?: { unmatchedNames?: string[]; timeOffImported?: number; availabilityImported?: number } | null;
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function fmtDate(d: string): string {
  const date = new Date(`${d}T12:00:00`);
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }) });
}

export default function RequestsPage() {
  const [timeOff, setTimeOff] = useState<TimeOffEntry[]>([]);
  const [coverageWarnings, setCoverageWarnings] = useState<Record<number, string[]>>({});
  const [employeeLocations, setEmployeeLocations] = useState<Record<string, string[]>>({});
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [fStatus, setFStatus] = useState<"all" | "pending" | "approved" | "declined">("pending");
  const [fWhen, setFWhen] = useState<"upcoming" | "past" | "all">("upcoming");
  const [fLocation, setFLocation] = useState("all");
  const [fSearch, setFSearch] = useState("");
  const [fProblems, setFProblems] = useState(false);
  const [availability, setAvailability] = useState<AvailabilityEntry[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [sync, setSync] = useState<Record<string, SyncRun>>({});
  const [squareEnv, setSquareEnv] = useState<string>();
  const [tab, setTab] = useState<"timeoff" | "availability">("timeoff");
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const locationChosen = useRef(false);
  function chooseLocation(id: string) {
    setFLocation(id);
    try {
      localStorage.setItem("requests.locationId", id);
    } catch {}
  }

  const load = useCallback(async () => {
    const [res, meta] = await Promise.all([
      api<{
        timeOff: TimeOffEntry[];
        coverageWarnings: Record<number, string[]>;
        employeeLocations: Record<string, string[]>;
        availability: AvailabilityEntry[];
        employees: Employee[];
        sync: Record<string, SyncRun>;
      }>("/api/requests"),
      api<{ squareEnv: string; locations: Array<{ id: string; name: string }>; manager?: { locationIds: string[] | null } }>("/api/meta"),
    ]);
    if (!locationChosen.current) {
      locationChosen.current = true;
      let remembered: string | null = null;
      try {
        remembered = localStorage.getItem("requests.locationId");
      } catch {}
      setFLocation(defaultLocation(meta.manager?.locationIds, (meta.locations ?? []).map((l) => l.id), remembered));
    }
    setTimeOff(res.timeOff);
    setCoverageWarnings(res.coverageWarnings ?? {});
    setEmployeeLocations(res.employeeLocations ?? {});
    setLocations(meta.locations ?? []);
    setAvailability(res.availability);
    setEmployees(res.employees.filter((e) => e.status === "ACTIVE"));
    setSync(res.sync);
    setSquareEnv(meta.squareEnv);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const nameById = useMemo(
    () => new Map(employees.map((e) => [e.id, e.displayName])),
    [employees],
  );

  async function syncNow() {
    setSyncing(true);
    setError(null);
    try {
      await api("/api/sync/scrape", { method: "POST" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sync failed");
      await load(); // sync_runs row will show the error too
    } finally {
      setSyncing(false);
    }
  }

  const scrape = sync.scrape;
  const today = new Date().toLocaleDateString("en-CA");
  const shownTimeOff = useMemo(() => {
    const q = fSearch.trim().toLowerCase();
    const rows = timeOff.filter((t) => {
      if (fStatus !== "all" && t.status !== fStatus) return false;
      if (fWhen === "upcoming" && t.endDate < today) return false;
      if (fWhen === "past" && t.endDate >= today) return false;
      if (fLocation !== "all" && !(employeeLocations[t.employeeId] ?? []).includes(fLocation)) return false;
      if (fProblems && !coverageWarnings[t.id]) return false;
      if (q && !(nameById.get(t.employeeId) ?? "").toLowerCase().includes(q) && !(t.reason ?? "").toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    // upcoming: soonest first; past: most recent first
    return rows.sort((a, b) => (fWhen === "past" ? b.startDate.localeCompare(a.startDate) : a.startDate.localeCompare(b.startDate)));
  }, [timeOff, fStatus, fWhen, fLocation, fSearch, fProblems, employeeLocations, coverageWarnings, nameById, today]);
  const unmatched = scrape?.summary?.unmatchedNames ?? [];
  const pendingUpcoming = useMemo(() => timeOff.filter((t) => t.status === "pending" && t.endDate >= today).length, [timeOff, today]);
  // Upcoming requests, any status, are what "also off" is counted from — not only the rows on screen.
  const upcoming = useMemo(() => timeOff.filter((t) => t.endDate >= today), [timeOff, today]);
  const alsoOffLine = useCallback(
    (t: TimeOffEntry) => (t.endDate < today || t.status === "declined" ? null : alsoOffText(t, alsoOff(t, upcoming, employeeLocations), (id) => nameById.get(id) ?? "someone")),
    [upcoming, employeeLocations, nameById, today],
  );
  const weeks = useMemo(() => groupByWeek(shownTimeOff), [shownTimeOff]);
  const statusBadge = (status: TimeOffEntry["status"]) =>
    `badge ${status === "approved" ? "bg-emerald-100 text-emerald-800" : status === "pending" ? "bg-amber-100 text-amber-800" : "bg-zinc-100 text-zinc-500"}`;
  async function removeTimeOff(t: TimeOffEntry) {
    const who = nameById.get(t.employeeId) ?? "this person";
    const days = `${fmtDate(t.startDate)}${t.endDate !== t.startDate ? ` → ${fmtDate(t.endDate)}` : ""}`;
    const fromSquare = t.source === "scrape" ? "\n\nThis one came from Square. Deleting it here does not change Square, and the next sync brings it back while Square still lists it." : "";
    if (!confirm(`Delete ${who}'s ${t.status} time off, ${days}, from the app?${fromSquare}`)) return;
    await api(`/api/timeoff/${t.id}`, { method: "DELETE" });
    await load();
  }

  return (
    <>
      <Nav squareEnv={squareEnv} />
      <main id="main" className="mx-auto max-w-screen-xl space-y-4 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold">Requests</h1>
          <span className="text-sm text-zinc-500">
            Approve or decline in Square — check who else is off here first. Status comes back on the next sync.
          </span>
          <a href={SQUARE_TIMEOFF_URL} target="_blank" rel="noreferrer" className="btn-secondary">
            Open requests in Square ↗
          </a>
          <div className="flex flex-wrap items-center gap-3 sm:ml-auto">
            {scrape ? (
              <span className="text-xs text-zinc-500">
                Last synced {new Date(scrape.startedAt).toLocaleString()}{" "}
                {scrape.status === "error" ? "❌" : scrape.status === "ok" ? "✓" : "…"}
              </span>
            ) : (
              <span className="text-xs text-zinc-500">Demo data</span>
            )}
            <button className="btn-secondary" onClick={syncNow} disabled={syncing}>
              {syncing ? "Syncing…" : "Sync requests now"}
            </button>
          </div>
        </div>

        {scrape?.status === "error" && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <strong>Request sync failed:</strong> {scrape.error}
            <div className="mt-1 text-xs">
              Manual entry below keeps everything working. 
            </div>
          </div>
        )}
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>
        )}
        {unmatched.length > 0 && (
          <UnmatchedNames names={unmatched} employees={employees} onMapped={load} />
        )}

        <div className="flex gap-1">
          <button
            className={tab === "timeoff" ? "btn-primary" : "btn-secondary"}
            onClick={() => setTab("timeoff")}
          >
            Time off ({pendingUpcoming} pending)
          </button>
          <button
            className={tab === "availability" ? "btn-primary" : "btn-secondary"}
            onClick={() => setTab("availability")}
          >
            Availability ({availability.length})
          </button>
        </div>

        {tab === "timeoff" ? (
          <>
            <div className="card flex flex-wrap items-end gap-3 p-3">
              <label className="block">
                <span className="label">When</span>
                <select className="input" value={fWhen} onChange={(e) => setFWhen(e.target.value as typeof fWhen)}>
                  <option value="upcoming">Upcoming</option>
                  <option value="past">Past</option>
                  <option value="all">All</option>
                </select>
              </label>
              <label className="block">
                <span className="label">Status</span>
                <select className="input" value={fStatus} onChange={(e) => setFStatus(e.target.value as typeof fStatus)}>
                  <option value="all">All</option>
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="declined">Declined / canceled</option>
                </select>
              </label>
              <label className="block">
                <span className="label">Location</span>
                <select className="input" value={fLocation} onChange={(e) => chooseLocation(e.target.value)}>
                  <option value="all">All locations</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
              {/* phone: When, Status and Location only, so the first request is on the first screen */}
              <div className="hidden sm:block">
                <label className="label">Search name or reason</label>
                <input className="input w-full sm:w-48" value={fSearch} onChange={(e) => setFSearch(e.target.value)} placeholder="e.g. Tessa" />
              </div>
              <label className="mb-2 hidden items-center gap-1.5 text-sm sm:flex">
                <input type="checkbox" checked={fProblems} onChange={(e) => setFProblems(e.target.checked)} /> coverage
                problems only
              </label>
              <span className="mb-2 text-xs text-zinc-500 sm:ml-auto">
                Showing {shownTimeOff.length} of {timeOff.length}
                {fLocation !== "all" && " · location = where they're tagged to an area"}
              </span>
            </div>
            {/* Phone: one card per request. The request arrives on a phone, so this page must read on one. */}
            <div className="space-y-3 sm:hidden">
              {weeks.map((w) => (
                <section key={w.weekStart} className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    {weekLabel(w.weekStart, today)} · {w.rows.length}
                  </h2>
                  {w.rows.map((t) => {
                    const also = alsoOffLine(t);
                    return (
                      <div key={t.id} className="card space-y-1 p-3 text-sm">
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-medium">{nameById.get(t.employeeId) ?? t.employeeId}</div>
                          <span className={statusBadge(t.status)}>{t.status}</span>
                        </div>
                        <div>
                          {fmtDate(t.startDate)}
                          {t.endDate !== t.startDate && ` → ${fmtDate(t.endDate)}`}
                          <span className="text-zinc-500"> · {t.startTime ? `${t.startTime}–${t.endTime}` : "all day"}</span>
                        </div>
                        {also && <div className="text-xs text-amber-800">{also}</div>}
                        {coverageWarnings[t.id]?.slice(0, 3).map((x) => (
                          <div key={x} className="text-xs text-red-700">
                            ⚠ {x}
                          </div>
                        ))}
                        <div className="flex items-center justify-between pt-1">
                          {t.status === "pending" ? (
                            <a href={SQUARE_TIMEOFF_URL} target="_blank" rel="noreferrer" className="btn-secondary">
                              Review in Square ↗
                            </a>
                          ) : (
                            <span className="text-xs text-zinc-500">{t.source === "scrape" ? "from Square" : "entered here"}</span>
                          )}
                          <button className="px-2 py-2 text-xs text-red-700" onClick={() => removeTimeOff(t)}>
                            delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </section>
              ))}
              {shownTimeOff.length === 0 && (
                <div className="card p-6 text-center text-sm text-zinc-500">
                  {timeOff.length === 0 ? "No time-off entries yet." : fStatus === "pending" ? "No pending requests here. Nothing waits on you." : "Nothing matches these filters."}
                </div>
              )}
            </div>

            {/* Laptop: the table, with a row for each week. */}
            <div className="card hidden overflow-x-auto sm:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                    <th className="px-3 py-2">Employee</th>
                    <th className="px-3 py-2">Dates</th>
                    <th className="px-3 py-2">Times</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Also off · coverage</th>
                    <th className="px-3 py-2">Source</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                {weeks.map((w) => (
                  <tbody key={w.weekStart}>
                    <tr className="border-b border-zinc-200 bg-zinc-50">
                      <td colSpan={7} className="px-3 py-1.5 text-xs font-semibold text-zinc-600">
                        {weekLabel(w.weekStart, today)} · {w.rows.length} request{w.rows.length === 1 ? "" : "s"}
                      </td>
                    </tr>
                    {w.rows.map((t) => {
                      const also = alsoOffLine(t);
                      return (
                        <tr key={t.id} className="border-b border-zinc-100 align-top">
                          <td className="whitespace-nowrap px-3 py-2 font-medium">{nameById.get(t.employeeId) ?? t.employeeId}</td>
                          <td className="whitespace-nowrap px-3 py-2">
                            {fmtDate(t.startDate)}
                            {t.endDate !== t.startDate && ` → ${fmtDate(t.endDate)}`}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2">{t.startTime ? `${t.startTime}–${t.endTime}` : "all day"}</td>
                          <td className="px-3 py-2">
                            <span className={statusBadge(t.status)}>{t.status}</span>
                            {t.status === "pending" && (
                              <a
                                href={SQUARE_TIMEOFF_URL}
                                target="_blank"
                                rel="noreferrer"
                                className="ml-2 inline-flex min-h-6 items-center whitespace-nowrap text-xs text-sky-700 hover:underline"
                                title="Approve or decline in the Square Dashboard; the status syncs back here"
                              >
                                Review in Square ↗
                              </a>
                            )}
                          </td>
                          <td className="px-3 py-2 text-xs">
                            {also && <div className="text-amber-800">{also}</div>}
                            {coverageWarnings[t.id] ? (
                              <div className={t.status === "pending" ? "text-amber-800" : "text-red-700"}>
                                {coverageWarnings[t.id].slice(0, 3).map((x) => (
                                  <div key={x}>⚠ {x}</div>
                                ))}
                                {coverageWarnings[t.id].length > 3 && (
                                  <div className="text-zinc-500">+{coverageWarnings[t.id].length - 3} more days</div>
                                )}
                              </div>
                            ) : also || t.status === "declined" || t.endDate < today ? null : (
                              <span className="text-zinc-500">nobody else off</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-xs text-zinc-500">{t.source}</td>
                          <td className="px-3 py-2 text-right">
                            <button className="min-h-6 cursor-pointer text-xs text-red-700 hover:underline" aria-label={`Delete time off for ${nameById.get(t.employeeId) ?? "this person"}`} onClick={() => removeTimeOff(t)}>
                              delete
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
                {shownTimeOff.length === 0 && (
                  <tbody>
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-zinc-500">
                        {timeOff.length === 0 ? "No time-off entries yet." : fStatus === "pending" ? "No pending requests here. Nothing waits on you." : "Nothing matches these filters."}
                      </td>
                    </tr>
                  </tbody>
                )}
              </table>
            </div>

            <details className="card p-3">
              <summary className="cursor-pointer text-sm font-medium">Add time off by hand</summary>
              <div className="mt-3">
                <AddTimeOff employees={employees} onAdded={load} />
              </div>
            </details>
          </>
        ) : (
          <>
            <AddAvailability employees={employees} onAdded={load} />
            <div className="card overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                    <th className="px-3 py-2">Employee</th>
                    <th className="px-3 py-2">When</th>
                    <th className="px-3 py-2">Times</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Source</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {availability.map((a) => (
                    <tr key={a.id} className="border-b border-zinc-100">
                      <td className="whitespace-nowrap px-3 py-2 font-medium">{nameById.get(a.employeeId) ?? a.employeeId}</td>
                      <td className="px-3 py-2">
                        {a.dayOfWeek != null
                          ? `Every ${DOW[a.dayOfWeek]}`
                          : `${a.startDate}${a.endDate && a.endDate !== a.startDate ? ` → ${a.endDate}` : ""}`}
                      </td>
                      <td className="px-3 py-2">{a.startTime ? `${a.startTime}–${a.endTime}` : "all day"}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`badge ${
                            a.type === "unavailable" ? "bg-red-100 text-red-800" : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {a.type}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-xs text-zinc-500">{a.source}</td>
                      <td className="px-3 py-2 text-right">
                        <button
                          className="text-xs text-red-700 hover:underline cursor-pointer"
                          onClick={async () => {
                            const who = nameById.get(a.employeeId) ?? "this person";
                            const what = a.dayOfWeek != null ? `every ${DOW[a.dayOfWeek]}` : `${a.startDate}`;
                            if (!confirm(`Delete ${who}'s ${a.type} entry for ${what} from the app?`)) return;
                            await api(`/api/availability/${a.id}`, { method: "DELETE" });
                            await load();
                          }}
                        >
                          delete
                        </button>
                      </td>
                    </tr>
                  ))}
                  {availability.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-zinc-500">
                        No availability entries yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>
    </>
  );
}

function UnmatchedNames({
  names,
  employees,
  onMapped,
}: {
  names: string[];
  employees: Employee[];
  onMapped: () => Promise<void>;
}) {
  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
      <strong>Unmatched names from last scrape</strong> — map them so future scrapes import
      automatically:
      <div className="mt-2 space-y-1">
        {names.map((n) => (
          <div key={n} className="flex items-center gap-2">
            <span className="w-48 font-medium">{n}</span>
            <select
              className="input"
              defaultValue=""
              onChange={async (e) => {
                if (!e.target.value) return;
                await api("/api/name-mappings", {
                  method: "POST",
                  json: { scrapedName: n, employeeId: e.target.value },
                });
                await onMapped();
              }}
            >
              <option value="">map to employee…</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.displayName}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
    </div>
  );
}

function AddTimeOff({ employees, onAdded }: { employees: Employee[]; onAdded: () => Promise<void> }) {
  const [employeeId, setEmployeeId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [allDay, setAllDay] = useState(true);
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("17:00");
  const [status, setStatus] = useState<"approved" | "pending">("approved");
  const [busy, setBusy] = useState(false);

  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="block">
        <span className="label">Employee</span>
        <select className="input" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
          <option value="">select…</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.displayName}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="label">Status</span>
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value as "approved" | "pending")}>
          <option value="approved">approved</option>
          <option value="pending">pending</option>
        </select>
      </label>
      <label className="block">
        <span className="label">From</span>
        <input type="date" className="input" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
      </label>
      <label className="block">
        <span className="label">To</span>
        <input type="date" className="input" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
      </label>
      <label className="mb-2 flex items-center gap-1.5 text-sm">
        <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> all day
      </label>
      {!allDay && (
        <>
          <label className="block">
            <span className="label">Start</span>
            <input type="time" className="input" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </label>
          <label className="block">
            <span className="label">End</span>
            <input type="time" className="input" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </label>
        </>
      )}
      <button
        className="btn-primary"
        disabled={busy || !employeeId || !startDate}
        onClick={async () => {
          setBusy(true);
          try {
            await api("/api/timeoff", {
              method: "POST",
              json: {
                employeeId,
                startDate,
                endDate: endDate || startDate,
                startTime: allDay ? null : startTime,
                endTime: allDay ? null : endTime,
                status,
              },
            });
            setStartDate("");
            setEndDate("");
            await onAdded();
          } finally {
            setBusy(false);
          }
        }}
      >
        Add time off
      </button>
    </div>
  );
}

function AddAvailability({ employees, onAdded }: { employees: Employee[]; onAdded: () => Promise<void> }) {
  const [employeeId, setEmployeeId] = useState("");
  const [dow, setDow] = useState("1");
  const [kind, setKind] = useState<"available" | "unavailable">("available");
  const [allDay, setAllDay] = useState(true);
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("17:00");
  const [busy, setBusy] = useState(false);

  return (
    <div className="card flex flex-wrap items-end gap-3 p-3">
      <label className="block">
        <span className="label">Employee</span>
        <select className="input" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
          <option value="">select…</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.displayName}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="label">Type</span>
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value as "available" | "unavailable")}>
          <option value="available">Available</option>
          <option value="unavailable">Unavailable</option>
        </select>
      </label>
      <label className="block">
        <span className="label">Every</span>
        <select className="input" value={dow} onChange={(e) => setDow(e.target.value)}>
          {DOW.map((d, i) => (
            <option key={d} value={i}>
              {d}
            </option>
          ))}
        </select>
      </label>
      <label className="mb-2 flex items-center gap-1.5 text-sm">
        <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> all day
      </label>
      {!allDay && (
        <>
          <label className="block">
            <span className="label">From</span>
            <input type="time" className="input" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </label>
          <label className="block">
            <span className="label">To</span>
            <input type="time" className="input" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </label>
        </>
      )}
      <button
        className="btn-primary"
        disabled={busy || !employeeId}
        onClick={async () => {
          setBusy(true);
          try {
            await api("/api/availability", {
              method: "POST",
              json: {
                employeeId,
                dayOfWeek: Number(dow),
                startTime: allDay ? null : startTime,
                endTime: allDay ? null : endTime,
                type: kind,
              },
            });
            await onAdded();
          } finally {
            setBusy(false);
          }
        }}
      >
        Add {kind === "available" ? "availability" : "unavailability"}
      </button>
    </div>
  );
}
