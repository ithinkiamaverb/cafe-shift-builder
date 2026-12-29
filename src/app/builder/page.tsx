"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import Nav from "../ui/Nav";
import Dialog from "../ui/Dialog";
import Menu from "../ui/Menu";
import WarningMark from "../ui/WarningMark";
import { fmtDate, plainDates } from "../ui/dates";
import { groupWarnings } from "@/lib/guardrails/engine";
import { api } from "../ui/api";
import { summarizeStaffView } from "@/lib/staff-view";
import WeekGrid, { parseCellId } from "./WeekGrid";
import DayView from "./DayView";
import ShiftModal, { type ModalState } from "./ShiftModal";
import PublishDialog from "./PublishDialog";
import RolesGrid, { parseRolesCellId } from "./RolesGrid";
import SlotPicker from "./SlotPicker";
import { fmtTime, localDate, localTime, shiftCostCents, shiftPaidHours, type Bundle, type Shift, type SlotInstance, type Overwrite } from "./types";
import { signedHours, weekHours } from "@/lib/labor-view";

interface Meta {
  manager: { name: string };
  locations: Array<{ id: string; name: string }>;
  areas: Array<{ id: number; locationId: string; name: string }>;
  squareEnv: string;
}
interface Template {
  id: number;
  name: string;
  locationId: string;
  workAreaId: number;
}

function mondayOf(d: Date): string {
  const day = (d.getDay() + 6) % 7; // Mon=0
  const monday = new Date(d.getTime() - day * 24 * 3_600_000);
  return monday.toLocaleDateString("en-CA");
}
function addDays(dateStr: string, n: number): string {
  return new Date(new Date(`${dateStr}T12:00:00`).getTime() + n * 24 * 3_600_000).toLocaleDateString("en-CA");
}

export default function BuilderPage() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [locationId, setLocationId] = useState<string>("");
  const [areaId, setAreaId] = useState<number | null>(null);
  const [weekStart, setWeekStart] = useState(mondayOf(new Date()));
  // The week sticks across reloads: kept in the address (?week=) and remembered
  // in the browser. A remembered week already in the past opens on this week.
  useEffect(() => {
    try {
      const fromUrl = new URLSearchParams(window.location.search).get("week");
      const saved = fromUrl ?? localStorage.getItem("builder.weekStart");
      if (!saved || !/^\d{4}-\d{2}-\d{2}$/.test(saved)) return;
      if (!fromUrl && saved < mondayOf(new Date())) return;
      goToWeek(mondayOf(new Date(`${saved}T12:00:00`)));
    } catch {}
  }, []);
  // Day view arrows cross into the next/previous week when they reach its edge.
  function goToDay(date: string) {
    const week = mondayOf(new Date(`${date}T12:00:00`));
    if (week !== weekStart) goToWeek(week);
    setDayDate(date);
  }
  function printSheets(dates: string[]) {
    const q = new URLSearchParams({ locationId, workAreaId: String(areaId), weekStart, dates: dates.join(",") });
    window.open(`/print/day-sheet?${q}`, "_blank");
  }
  function goToWeek(week: string) {
    setWeekStart(week);
    try {
      localStorage.setItem("builder.weekStart", week);
      const url = new URL(window.location.href);
      url.searchParams.set("week", week);
      window.history.replaceState(null, "", url);
    } catch {}
  }
  const [bundle, setBundle] = useState<Bundle | null>(null);
  // Only the newest load may set the grid: quick clicks on the week arrows fire
  // overlapping requests, and an older week answering last showed the wrong dates.
  const loadSeq = useRef(0);
  const [loading, setLoading] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [onlyUnseen, setOnlyUnseen] = useState(false);
  // People (rows = staff) or Roles (rows = role slots like Opening Register)
  const [view, setView] = useState<"people" | "roles">("people");
  const [picker, setPicker] = useState<{ inst: SlotInstance; shift: Shift | null } | null>(null);
  useEffect(() => {
    try {
      if (localStorage.getItem("builder.view") === "roles") setView("roles");
    } catch {}
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("builder.view", view);
    } catch {}
  }, [view]);
  const [dayDate, setDayDate] = useState<string | null>(null); // null = week view
  const [modal, setModal] = useState<ModalState | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [selectedShiftId, setSelectedShiftId] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<Shift | null>(null);
  const [hoverCell, setHoverCell] = useState<{ employeeId: string | null; date: string } | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // Messages float over the page, so the grid never jumps; longer ones stay up longer.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), Math.max(4000, toast.length * 70));
    return () => clearTimeout(t);
  }, [toast]);
  const [applying, setApplying] = useState<Template | null>(null);
  // shifts the last pull found differing from Square at the same version (app copy kept)
  const [keptHere, setKeptHere] = useState<string[]>([]);
  const [reverting, setReverting] = useState(false);
  // What a publish of this schedule will replace of what staff see now, read from Square on
  // every load — it names each shift and survives a reload (the count above lives in this tab only).
  const [overwrites, setOverwrites] = useState<Overwrite[]>([]);
  const [overwritesNote, setOverwritesNote] = useState<string | null>(null);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  // bootstrap meta + restore last picker state
  useEffect(() => {
    void (async () => {
      try {
        const m = await api<Meta>("/api/meta");
        setMeta(m);
        const savedLoc = localStorage.getItem("builder.locationId");
        const savedArea = Number(localStorage.getItem("builder.areaId"));
        const loc = m.locations.find((l) => l.id === savedLoc)?.id ?? m.locations[0]?.id ?? "";
        setLocationId(loc);
        const areasForLoc = m.areas.filter((a) => a.locationId === loc);
        setAreaId(areasForLoc.find((a) => a.id === savedArea)?.id ?? areasForLoc[0]?.id ?? null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load");
      }
    })();
  }, []);

  const load = useCallback(async () => {
    if (!locationId || !areaId) {
      setBundle(null);
      return;
    }
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const b = await api<Bundle>(
        `/api/schedule?locationId=${encodeURIComponent(locationId)}&workAreaId=${areaId}&weekStart=${weekStart}`,
      );
      if (seq !== loadSeq.current) return;
      setBundle(b);
      setError(null);
      // Only ask Square when something is waiting to be sent that Square already holds.
      const waiting = b.pendingDeletes > 0 || b.shifts.some((s) => s.squareShiftId && s.status !== "published");
      if (!waiting) {
        setOverwrites([]);
        setOverwritesNote(null);
      } else {
        void api<{ overwrites: Overwrite[]; unreadable: number; notChecked: number }>(`/api/publish/overwrites?scheduleId=${b.schedule.id}`)
          .then((r) => {
            if (seq !== loadSeq.current) return;
            setOverwrites(r.overwrites);
            const missed = r.unreadable + r.notChecked;
            setOverwritesNote(missed > 0 ? `${missed} more shift${missed === 1 ? "" : "s"} could not be compared with Square just now.` : null);
          })
          .catch(() => {
            if (seq !== loadSeq.current) return;
            setOverwrites([]);
            setOverwritesNote("Could not ask Square what staff see now, so shifts a publish will replace are not listed.");
          });
      }
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setError(e instanceof Error ? e.message : "Failed to load schedule");
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [locationId, areaId, weekStart]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (locationId) localStorage.setItem("builder.locationId", locationId);
    if (areaId) localStorage.setItem("builder.areaId", String(areaId));
  }, [locationId, areaId]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || modal || publishOpen) return;
      if (e.key === "c" && selectedShiftId && bundle) {
        const s = bundle.shifts.find((x) => x.id === selectedShiftId);
        if (s) {
          setClipboard(s);
          setToast("Shift copied — hover a cell and press ⌘V");
        }
      }
      if (e.key === "v" && clipboard && hoverCell && bundle) {
        e.preventDefault();
        const tz = bundle.location.timezone;
        void api("/api/shifts", {
          method: "POST",
          json: {
            scheduleId: bundle.schedule.id,
            employeeIds: [hoverCell.employeeId],
            squareJobId: clipboard.squareJobId,
            date: hoverCell.date,
            startTime: localTime(clipboard.startAt, tz),
            endTime: localTime(clipboard.endAt, tz),
            breakMin: clipboard.breakMin,
            note: clipboard.note ?? undefined,
          },
        })
          .then(load)
          .catch((err) => {
            setToast(err instanceof Error ? err.message : "Paste failed");
          });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedShiftId, clipboard, hoverCell, bundle, modal, publishOpen, load]);

  async function onDragEnd(ev: DragEndEvent) {
    if (!bundle || !ev.over) return;
    const target = parseCellId(String(ev.over.id));
    if (!target) return;
    const shift = bundle.shifts.find((s) => s.id === ev.active.id);
    if (!shift) return;
    const tz = bundle.location.timezone;
    if (shift.employeeId === target.employeeId && localDate(shift.startAt, tz) === target.date) return;
    // optimistic move
    setBundle({
      ...bundle,
      shifts: bundle.shifts.map((s) =>
        s.id === shift.id ? { ...s, employeeId: target.employeeId } : s,
      ),
    });
    try {
      await api(`/api/shifts/${shift.id}`, {
        method: "PATCH",
        json: { employeeId: target.employeeId, date: target.date },
      });
    } catch (err) {
      // overlap rejected by the server — revert via reload and explain
      setToast(`${err instanceof Error ? err.message : "Move failed"}`);
    }
    await load();
  }

  // Roles view drag: drop a chip on another person to swap their roles, or on
  // an empty slot to move them into it. The server swaps/moves atomically so the
  // half-done state never trips the double-booking guard.
  async function onRolesDragEnd(ev: DragEndEvent) {
    if (!bundle || !ev.over) return;
    const target = parseRolesCellId(String(ev.over.id));
    if (!target) return;
    const sourceShiftId = String(ev.active.id);
    if (target.shiftId === sourceShiftId) return; // dropped back on itself
    const body = target.shiftId
      ? { scheduleId: bundle.schedule.id, sourceShiftId, targetShiftId: target.shiftId }
      : { scheduleId: bundle.schedule.id, sourceShiftId, targetSlotId: target.slotId, targetDate: target.date };
    try {
      await api("/api/slots/swap", { method: "POST", json: body });
    } catch (err) {
      setToast(`${err instanceof Error ? err.message : "Could not move that shift"}`);
    }
    await load();
  }

  const [pulling, setPulling] = useState(false);
  const [syncedAt, setSyncedAt] = useState<Date | null>(null);
  // Last automatic pull per location+week, so flipping between weeks doesn't re-pull every time.
  const lastPull = useRef(new Map<string, number>());
  /**
   * Bring this location's week in from Square's own scheduler (read-only against Square).
   * quiet = the automatic pull on opening a week: no toast unless something changed.
   */
  async function pullFromSquare(opts: { quiet?: boolean } = {}) {
    if (!locationId) return;
    const key = `${locationId}|${weekStart}`;
    setPulling(true);
    try {
      const { report } = await api<{
        report: {
          inserted: number;
          updated: number;
          unchanged: number;
          conflicts: Array<{ reason: string }>;
          keptHere: Array<{ localId: string }>;
          skipped: Array<{ job: string; count: number; reason: string }>;
          unknownPeople: number;
        };
      }>("/api/schedule/import-square", { method: "POST", json: { locationId, weekStart } });
      const parts = [
        `${report.inserted} new`,
        `${report.updated} updated`,
        `${report.unchanged} already current`,
        report.conflicts.length ? `${report.conflicts.length} kept as edited here` : "",
        report.keptHere.length ? `${report.keptHere.length} differ from Square (app's version kept — see below)` : "",
        ...report.skipped.map((s) => `${s.count} ${s.job} not imported (${s.reason})`),
        report.unknownPeople ? `${report.unknownPeople} with someone not on the roster (kept as open shifts)` : "",
      ].filter(Boolean);
      lastPull.current.set(key, Date.now());
      setKeptHere(report.keptHere.map((k) => k.localId));
      setSyncedAt(new Date());
      const changed = report.inserted + report.updated + report.conflicts.length + report.skipped.length;
      if (!opts.quiet || changed > 0) {
        setToast(`${opts.quiet ? "Synced with Square" : "Pulled from Square"} (whole location, this week): ${parts.join(" · ")}`);
      }
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Pull from Square failed";
      if (opts.quiet) {
        setToast(`Couldn't sync with Square just now (${msg}). Showing what the app has; press Pull from Square to retry.`);
      } else {
        setError(msg);
      }
    } finally {
      setPulling(false);
    }
  }

  // Managers will forget the button: pull automatically whenever a location's week opens,
  // at most once every 5 minutes per location+week. The page shows the app's copy first.
  useEffect(() => {
    if (!locationId || !weekStart) return;
    const last = lastPull.current.get(`${locationId}|${weekStart}`);
    if (last && Date.now() - last < 5 * 60_000) return;
    void pullFromSquare({ quiet: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId, weekStart]);

  async function useSquareForKept() {
    setReverting(true);
    let done = 0;
    try {
      for (const id of keptHere) {
        await api(`/api/shifts/${id}/use-square`, { method: "POST" });
        done++;
      }
      setKeptHere([]);
      setToast(`Copied Square's version onto ${done} shift${done === 1 ? "" : "s"}`);
    } catch (e) {
      setError(`Used Square's version for ${done} of ${keptHere.length}: ${e instanceof Error ? e.message : "failed"}`);
    } finally {
      setReverting(false);
      await load();
    }
  }

  async function copyPreviousWeek() {
    if (!locationId || !areaId) return;
    try {
      const res = await api<{
        copied: number;
        conflictReport: { total: number; red: number };
        skipped: string[];
      }>("/api/schedule/copy-previous-week", {
        method: "POST",
        json: { locationId, workAreaId: areaId, weekStart },
      });
      setToast(
        `Copied ${res.copied} shifts.` +
          (res.skipped.length > 0 ? ` Skipped ${res.skipped.length} (would overlap existing shifts).` : "") +
          ` ${res.conflictReport.total} warnings (${res.conflictReport.red} red).`,
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Copy failed");
    }
  }

  async function applyTemplate(t: Template, includeAssignees: boolean) {
    setApplying(null);
    try {
      const applied = await api<{ created: number; skipped: string[] }>(`/api/templates/${t.id}/apply`, {
        method: "POST",
        json: { weekStart, includeAssignees },
      });
      setToast(
        `Added ${applied.created} shifts from "${t.name}"` +
          (applied.skipped.length > 0 ? `; skipped ${applied.skipped.length} that would double-book someone` : ""),
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not use the template");
    }
  }

  async function loadTemplates() {
    const res = await api<{ templates: Template[] }>("/api/templates");
    setTemplates(res.templates.filter((t) => t.workAreaId === areaId));
  }

  const areasForLocation = useMemo(
    () => (meta?.areas ?? []).filter((a) => a.locationId === locationId),
    [meta, locationId],
  );

  const weekCost = bundle
    ? bundle.shifts.reduce((sum, s) => sum + shiftCostCents(s, bundle.wages), 0)
    : 0;
  const budget = bundle?.area.weeklyBudgetCents ?? null;
  const hoursLine = weekHours(
    bundle ? bundle.shifts.reduce((sum, s) => sum + shiftPaidHours(s), 0) : 0,
    bundle?.lastWeek ?? [],
  );
  const unpublished = bundle
    ? bundle.shifts.filter((s) => s.status !== "published").length + bundle.pendingDeletes
    : 0;
  const staffSee = bundle ? summarizeStaffView(bundle.shifts, bundle.pendingDeletes) : null;

  return (
    <>
      <Nav squareEnv={meta?.squareEnv} />
      <main id="main" className="mx-auto max-w-screen-2xl space-y-3 p-4">
        <h1 className="sr-only">Schedule builder</h1>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="input"
            aria-label="Location"
            value={locationId}
            onChange={(e) => {
              setLocationId(e.target.value);
              const first = (meta?.areas ?? []).find((a) => a.locationId === e.target.value);
              setAreaId(first?.id ?? null);
            }}
          >
            {(meta?.locations ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <select
            className="input"
            aria-label="Area"
            value={areaId ?? ""}
            onChange={(e) => setAreaId(Number(e.target.value) || null)}
          >
            {areasForLocation.length === 0 && <option value="">no areas — create one first</option>}
            {areasForLocation.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          <div className="flex items-center rounded-md border border-zinc-300 bg-white">
            <button className="px-2 py-1.5 text-sm hover:bg-zinc-100 cursor-pointer" aria-label="Previous week" onClick={() => goToWeek(addDays(weekStart, -7))}>
              ←
            </button>
            {/* Week picker: the native date input sits invisibly over the label, so a
                click opens the browser's own calendar (iPad and Chromebook included);
                any day picked jumps to the week that contains it (weeks start Monday). */}
            <label
              className="relative border-x border-zinc-200 px-3 py-1.5 text-sm hover:bg-zinc-100 cursor-pointer"
              title="Pick a date to jump to its week"
            >
              Week of {fmtDate(weekStart, { year: true })} <span className="text-zinc-500">▾</span>
              <input
                type="date"
                aria-label="Pick a week"
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                value={weekStart}
                onClick={(e) => {
                  try {
                    e.currentTarget.showPicker?.();
                  } catch {
                    /* older browsers open the picker on focus instead */
                  }
                }}
                onChange={(e) => {
                  if (e.target.value) goToWeek(mondayOf(new Date(`${e.target.value}T12:00:00`)));
                }}
              />
            </label>
            <button className="px-2 py-1.5 text-sm hover:bg-zinc-100 cursor-pointer" aria-label="Next week" onClick={() => goToWeek(addDays(weekStart, 7))}>
              →
            </button>
          </div>
          {weekStart !== mondayOf(new Date()) && (
            <button className="btn-secondary" onClick={() => goToWeek(mondayOf(new Date()))} title="Jump to this week">
              This week
            </button>
          )}

          {dayDate ? (
            <>
              <button className="btn-secondary" onClick={() => setDayDate(null)}>
                ← Week view
              </button>
              <div className="flex items-center rounded-md border border-zinc-300 bg-white">
                <button className="px-2 py-1.5 text-sm hover:bg-zinc-100 cursor-pointer" aria-label="Previous day" title="Previous day" onClick={() => goToDay(addDays(dayDate, -1))}>
                  ‹
                </button>
                <span className="px-2 text-sm font-medium">
                  {new Date(`${dayDate}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}
                </span>
                <button className="px-2 py-1.5 text-sm hover:bg-zinc-100 cursor-pointer" aria-label="Next day" title="Next day" onClick={() => goToDay(addDays(dayDate, 1))}>
                  ›
                </button>
              </div>
            </>
          ) : (
            <div className="flex overflow-hidden rounded-md border border-zinc-300 bg-white" role="group" aria-label="View">
              {(["people", "roles"] as const).map((v) => (
                <button
                  key={v}
                  aria-pressed={view === v}
                  className={`px-3 py-1.5 text-sm cursor-pointer ${view === v ? "bg-zinc-900 text-white" : "hover:bg-zinc-100"}`}
                  onClick={() => setView(v)}
                  title={v === "roles" ? "Rows are role slots (Opening Register, Mid…); fill each with a person" : "Rows are people"}
                >
                  {v === "people" ? "People" : "Roles"}
                </button>
              ))}
            </div>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {bundle && bundle.shifts.some((s) => !s.employeeId) && (
              <button
                className="btn-secondary"
                title="Assign open shifts by tags, availability, time off, max hours, fewest weekly hours"
                onClick={async () => {
                  const res = await api<{ assigned: number; unfilled: number }>(
                    "/api/schedule/autofill",
                    { method: "POST", json: { scheduleId: bundle.schedule.id } },
                  );
                  setToast(
                    `Auto-filled ${res.assigned} shift${res.assigned === 1 ? "" : "s"}` +
                      (res.unfilled > 0 ? `; ${res.unfilled} left open (no eligible employee)` : ""),
                  );
                  await load();
                }}
              >
                Auto-fill ({bundle.shifts.filter((s) => !s.employeeId).length})
              </button>
            )}
            <button
              className="btn-secondary"
              onClick={() => pullFromSquare()}
              disabled={pulling}
              title="Bring in shifts already built in Square for this location and week, so publishing never duplicates them"
            >
              {pulling ? "Pulling…" : "Pull from Square"}
            </button>
            <Menu label="Print" title="Print day sheets or this week's grid">
                {dayDate && (
                  <button className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-zinc-100 cursor-pointer" onClick={() => printSheets([dayDate])}>
                    Day sheet for {new Date(`${dayDate}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" })}
                  </button>
                )}
                <button className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-zinc-100 cursor-pointer" onClick={() => bundle && printSheets(bundle.dates)}>
                  Day sheets for the whole week
                </button>
                {!dayDate && (
                  <button
                    className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-zinc-100 cursor-pointer"
                    onClick={() => window.print()}
                    title="Prints the week grid as it is on screen — for the wall, no checklist"
                  >
                    This week&apos;s grid, as on screen
                  </button>
                )}
                <div className="my-1 border-t border-zinc-100" />
                <a className="block rounded px-2 py-1.5 text-sm text-zinc-600 hover:bg-zinc-100" href={`/day-sheet?locationId=${encodeURIComponent(locationId)}`}>
                  Edit day-sheet checklist…
                </a>
            </Menu>
            <Menu label="Templates" onOpen={() => void loadTemplates()}>
                <button
                  className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-zinc-100 cursor-pointer"
                  onClick={async () => {
                    const name = prompt("Template name (saves this week's shifts):");
                    if (!name || !bundle) return;
                    await api("/api/templates", {
                      method: "POST",
                      json: { name, scheduleId: bundle.schedule.id },
                    });
                    await loadTemplates();
                    setToast(`Template "${name}" saved`);
                  }}
                >
                  Save this week as a template
                </button>
                <button
                  className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-zinc-100 cursor-pointer"
                  onClick={copyPreviousWeek}
                >
                  Copy previous week
                </button>
                {templates.length > 0 && <div className="my-1 border-t border-zinc-100" />}
                {templates.map((t) => (
                  <div key={t.id} className="flex items-center">
                    <button
                      className="flex-1 rounded px-2 py-1.5 text-left text-sm hover:bg-zinc-100 cursor-pointer"
                      onClick={() => setApplying(t)}
                    >
                      {t.name}
                    </button>
                    <button
                      className="min-h-6 min-w-6 text-xs text-red-700 hover:underline cursor-pointer"
                      title="Delete template"
                      aria-label={`Delete template ${t.name}`}
                      onClick={async () => {
                        if (!confirm(`Delete template "${t.name}"?`)) return;
                        await api(`/api/templates/${t.id}`, { method: "DELETE" });
                        await loadTemplates();
                      }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
            </Menu>
            <button
              className="btn-primary"
              onClick={() => setPublishOpen(true)}
              disabled={!bundle}
              title={unpublished === 0 ? "Everything is published" : undefined}
            >
              Publish{unpublished > 0 ? ` (${unpublished})` : ""}
            </button>
          </div>
        </div>

        {bundle && (
          <div className="flex min-h-[34px] flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="text-xs text-zinc-600" title="The builder pulls this location's week from Square when you open it (and hourly in the background).">
              {pulling
                ? "Syncing with Square…"
                : syncedAt
                  ? `Synced with Square ${syncedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
                  : "Not synced with Square yet"}
            </span>
            <span>
              Scheduled cost: <strong>${Math.round(weekCost / 100).toLocaleString("en-US")}</strong>
              {budget != null && (
                <span className={weekCost > budget ? "ml-1 font-semibold text-red-700" : "ml-1 text-zinc-500"}>
                  / ${Math.round(budget / 100).toLocaleString("en-US")} budget{weekCost > budget && " — over"}
                </span>
              )}
            </span>
            <span
              title={
                hoursLine.average == null
                  ? "No 5-week history for this area yet"
                  : hoursLine.source === "actual"
                    ? `The 5-week figure is the sum of the row under the day headers: average hours worked (Square timecards) by ${bundle.area.name}-tagged staff on each weekday over the last 5 weeks`
                    : `The 5-week figure is the sum of the row under the day headers. Some days have no timecards yet, so they use average scheduled hours (marked ~)`
              }
            >
              <strong>{hoursLine.scheduled.toFixed(1)} h</strong> scheduled
              {hoursLine.average != null && (
                <>
                  {" "}· 5-week {hoursLine.source === "actual" ? "actual" : "average ~"} {hoursLine.average.toFixed(1)} h ·{" "}
                  <strong>{signedHours(hoursLine.difference!)}</strong>
                </>
              )}
            </span>
            {bundle.warningsSummary.total > 0 && (
              <Menu
                label={
                  <>
                    <WarningMark severity={bundle.warningsSummary.red > 0 ? "red" : "warn"} /> {bundle.warningsSummary.total} warning
                    {bundle.warningsSummary.total === 1 ? "" : "s"}
                  </>
                }
                title="Read this week's warnings"
                buttonClass={`flex min-h-6 cursor-pointer items-center gap-1 hover:underline ${
                  bundle.warningsSummary.red > 0 ? "text-red-700" : "text-amber-700"
                }`}
                panelClass="left-0 max-h-80 w-[min(26rem,calc(100vw-2rem))] overflow-y-auto p-3"
              >
                <ul className="space-y-1.5 text-zinc-900">
                  {groupWarnings(bundle.shifts).map((f) => (
                    <li key={f.key} className="flex items-start gap-2">
                      <WarningMark severity={f.severity} className="mt-0.5" />
                      <span>
                        {plainDates(f.message)}
                        {f.shiftIds.length > 1 && <span className="text-zinc-500"> · {f.shiftIds.length} shifts</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </Menu>
            )}
            {bundle.sync.square?.status === "error" && (
              <span className="text-red-700">Square sync failing — check Roster page</span>
            )}
            {bundle.sync.scrape?.status === "error" && (
              <span className="text-red-700">Request scraper failing — check Requests page</span>
            )}
            {loading && <span className="text-zinc-500">refreshing…</span>}
            <div className="ml-auto flex items-center gap-3">
          {!dayDate && view === "roles" && bundle && bundle.roles.rows.length > 0 && (
            <button
              className="btn-secondary"
              title="Add an open shift for every slot not yet filled this week"
              onClick={async () => {
                try {
                  const r = await api<{ created: number }>("/api/slots/generate", { method: "POST", json: { scheduleId: bundle.schedule.id } });
                  setToast(r.created ? `Added ${r.created} open slot shifts — fill them, or use Auto-fill` : "Every slot this week already has a shift");
                  await load();
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Generate failed");
                }
              }}
            >
              Generate from pattern
            </button>
          )}
          {(dayDate || view === "people") && (
          <label className="flex items-center gap-1.5 text-sm text-zinc-600">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            Everyone at this location
          </label>
          )}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">{plainDates(error)}</div>
        )}
        <div role="status" className="no-print pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-center">
          {toast && (
            <div className="pointer-events-auto flex max-w-2xl items-start gap-3 rounded-md bg-zinc-900 px-4 py-2.5 text-sm text-white shadow-lg">
              <span>{plainDates(toast)}</span>
              <button className="min-h-6 cursor-pointer font-medium underline" onClick={() => setToast(null)}>
                Dismiss
              </button>
            </div>
          )}
        </div>
        {keptHere.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <span>
              {keptHere.length} shift{keptHere.length === 1 ? "" : "s"} at this location this week{" "}
              {keptHere.length === 1 ? "differs" : "differ"} from Square. The app shows its own unpublished change; Square
              (and staff) still see the old one. Publish to send the app&apos;s version, or:
            </span>
            <button className="btn-secondary" onClick={useSquareForKept} disabled={reverting}>
              {reverting ? "Copying…" : `Use Square's version for ${keptHere.length === 1 ? "it" : `all ${keptHere.length}`}`}
            </button>
          </div>
        )}

        {(overwrites.length > 0 || overwritesNote) && (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            {overwrites.length > 0 && (
              <>
                <strong>
                  Publishing {bundle?.area.name ?? "this area"} will replace what staff see for {overwrites.length} shift{overwrites.length === 1 ? "" : "s"}:
                </strong>
                <ul className="mt-1 space-y-0.5">
                  {overwrites.map((o) => (
                    <li key={o.shiftId}>
                      {plainDates(o.staffSee)} <span aria-hidden>→</span> <strong>{plainDates(o.willBe)}</strong>
                    </li>
                  ))}
                </ul>
                <div className="mt-1 text-xs">Open a shift to see who changed it, or to use Square&apos;s version.</div>
              </>
            )}
            {overwritesNote && <div className="text-xs">{overwritesNote}</div>}
          </div>
        )}

        {bundle && bundle.employees.length === 0 && !showAll && (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            No employees are tagged to {bundle.area.name} yet — tag them on the Roster page, or
            check &quot;Everyone at this location&quot;.
          </div>
        )}

        {bundle && staffSee && staffSee.total + staffSee.removedHere > 0 && (
          <div
            className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-1.5 text-sm ${
              staffSee.allSeen
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-amber-200 bg-amber-50 text-amber-900"
            }`}
          >
            <strong>{staffSee.headline}</strong>
            {staffSee.details.length > 0 && <span>· {staffSee.details.join(" · ")}</span>}
            {!staffSee.allSeen && view === "people" && !dayDate && (
              <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs">
                <input type="checkbox" checked={onlyUnseen} onChange={(e) => setOnlyUnseen(e.target.checked)} />
                Show only what staff can&apos;t see yet
              </label>
            )}
          </div>
        )}

        {bundle && !dayDate && view === "roles" && (
          <DndContext sensors={sensors} onDragEnd={onRolesDragEnd}>
          <RolesGrid
            bundle={bundle}
            onFill={(inst, shift) => setPicker({ inst, shift })}
            onTakeOut={async (shift) => {
              try {
                await api("/api/slots/unlink", { method: "POST", json: { shiftId: shift.id } });
                await load();
              } catch (e) {
                setError(e instanceof Error ? e.message : "Could not take the shift out of the slot");
              }
            }}
            onConfirm={async (inst, shift) => {
              try {
                await api("/api/slots/fill", {
                  method: "POST",
                  json: { scheduleId: bundle.schedule.id, slotId: inst.slotId, date: inst.date, employeeId: shift.employeeId, shiftId: shift.id },
                });
                await load();
              } catch (e) {
                setError(e instanceof Error ? e.message : "Confirm failed");
              }
            }}
            onSkip={async (inst, skip) => {
              await api("/api/slots/skip", { method: "POST", json: { scheduleId: bundle.schedule.id, slotId: inst.slotId, date: inst.date, skip } });
              await load();
            }}
            onEditShift={(s) => setModal({ mode: "edit", shift: s })}
          />
          </DndContext>
        )}
        {bundle && !dayDate && view === "people" && (
          <DndContext sensors={sensors} onDragEnd={onDragEnd}>
            <WeekGrid
              bundle={bundle}
              showAll={showAll}
              onlyUnseen={onlyUnseen && !staffSee?.allSeen}
              selectedShiftId={selectedShiftId}
              onSelectShift={(s) => setSelectedShiftId(s.id)}
              onEditShift={(s) => setModal({ mode: "edit", shift: s })}
              onCreateAt={(employeeId, date) => setModal({ mode: "create", employeeId, date })}
              onHoverCell={(employeeId, date) => setHoverCell({ employeeId, date })}
              onDayClick={(d) => setDayDate(d)}
              onAddNote={async (date) => {
                const note = prompt(`Note for ${fmtDate(date, { weekday: true })} (e.g. "Farmers market", "catering 40ppl"):`);
                if (!note?.trim() || !bundle) return;
                await api("/api/day-notes", {
                  method: "POST",
                  json: { locationId: bundle.location.id, date, note },
                });
                await load();
              }}
              onDeleteNote={async (id) => {
                await api(`/api/day-notes/${id}`, { method: "DELETE" });
                await load();
              }}
            />
          </DndContext>
        )}
        {bundle && dayDate && (
          <DayView
            bundle={bundle}
            date={dayDate}
            showAll={showAll}
            onEditShift={(s) => setModal({ mode: "edit", shift: s })}
            onCreateAt={(employeeId, date, startTime) => setModal({ mode: "create", employeeId, date, startTime })}
            onChanged={load}
          />
        )}

        {bundle && (
          <p className="text-xs text-zinc-500">
            {dayDate
              ? "Click an empty spot to add · drag a shift to move it, or its ends to change the hours · click a shift to edit"
              : view === "roles"
                ? "Click a name to edit the shift · drag a shift onto another to swap, or onto an empty slot to move it"
                : "Click a cell to add · drag a shift to move it · click a shift to edit · ⌘C/⌘V copies the last shift you opened into the cell under the pointer · click a day for day view"}
          </p>
        )}
      </main>

      {applying && (
        <Dialog title={`Use "${applying.name}" for the week of ${fmtDate(weekStart, { year: true })}?`} onClose={() => setApplying(null)}>
          <p className="text-sm text-zinc-600">
            Adds the template&apos;s shifts to this week. Shifts that would double-book someone are skipped.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button className="btn-secondary" onClick={() => setApplying(null)}>
              Cancel
            </button>
            <button className="btn-secondary" onClick={() => void applyTemplate(applying, false)}>
              As open shifts
            </button>
            <button className="btn-primary" onClick={() => void applyTemplate(applying, true)}>
              With the same people
            </button>
          </div>
        </Dialog>
      )}
      {modal && bundle && (
        <ShiftModal state={modal} bundle={bundle} onClose={() => setModal(null)} onSaved={load} />
      )}
      {picker && bundle && (
        <SlotPicker
          scheduleId={bundle.schedule.id}
          inst={picker.inst}
          current={picker.shift}
          onClose={() => setPicker(null)}
          currentInferred={bundle.roles.matches[picker.inst.key]?.kind === "inferred"}
          otherShifts={bundle.roles.otherShiftIds
            .map((id) => bundle.shifts.find((s) => s.id === id))
            .filter((s): s is Shift => !!s && localDate(s.startAt, bundle.location.timezone) === picker.inst.date)
            .map((s) => ({
              shift: s,
              name: s.employeeId ? (bundle.locationEmployees.find((e) => e.id === s.employeeId)?.displayName ?? "Someone not on this roster") : "Open",
              time: `${fmtTime(localTime(s.startAt, bundle.location.timezone))}–${fmtTime(localTime(s.endAt, bundle.location.timezone))}`,
              job: bundle.jobs.find((j) => j.id === s.squareJobId)?.title ?? "",
            }))}
          onUseShift={async (shift) => {
            // Same person → fillSlot links the shift to the slot and changes nothing staff see.
            await api("/api/slots/fill", {
              method: "POST",
              json: { scheduleId: bundle.schedule.id, slotId: picker.inst.slotId, date: picker.inst.date, employeeId: shift.employeeId, shiftId: shift.id },
            });
            await load();
          }}
          onPick={async (employeeId) => {
            await api("/api/slots/fill", {
              method: "POST",
              json: { scheduleId: bundle.schedule.id, slotId: picker.inst.slotId, date: picker.inst.date, employeeId, shiftId: picker.shift?.id },
            });
            await load();
          }}
        />
      )}
      {publishOpen && bundle && (
        <PublishDialog bundle={bundle} overwrites={overwrites} overwritesNote={overwritesNote} onClose={() => setPublishOpen(false)} onPublished={load} />
      )}
    </>
  );
}
