"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import Nav from "../ui/Nav";
import { api } from "../ui/api";
import { fmtDate } from "../ui/dates";
import WarningMark from "../ui/WarningMark";
import { describeDay, type AreaCoverage, type CellState, type CoverageCell, type CoverageLevel } from "@/lib/coverage";

interface Meta {
  locations: Array<{ id: string; name: string }>;
  squareEnv: string;
}
interface Coverage {
  weekStart: string;
  dates: string[];
  cells: Record<string, Record<string, CoverageCell>>;
  areas: AreaCoverage[];
  employees: Array<{ id: string; name: string; areaIds: number[] }>;
  untagged: Array<{ id: string; name: string }>;
}

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const LEVEL_STYLE: Record<CoverageLevel, { box: string; text: string; label: string }> = {
  short: { box: "bg-red-100 border-red-300", text: "text-red-700", label: "Below minimum" },
  at_risk: { box: "bg-amber-100 border-amber-300", text: "text-amber-800", label: "At risk — pending time off or unconfirmed" },
  tight: { box: "bg-yellow-50 border-yellow-200", text: "text-yellow-800", label: "Exactly at minimum" },
  ok: { box: "bg-emerald-50 border-emerald-200", text: "text-emerald-700", label: "Covered" },
};

const CELL_STYLE: Record<CellState, { cls: string; label: string }> = {
  available: { cls: "bg-emerald-50 text-emerald-700", label: "Available" },
  partial: { cls: "bg-yellow-50 text-yellow-800", label: "Partial" },
  not_set: { cls: "border border-dashed border-zinc-300 bg-white text-zinc-500", label: "Not set" },
  requested: { cls: "bg-amber-100 text-amber-800 ring-1 ring-inset ring-amber-300", label: "Requested off" },
  timeoff: { cls: "bg-red-100 text-red-700", label: "Time off" },
  unavailable: { cls: "bg-zinc-100 text-zinc-600", label: "Unavailable" },
};

function mondayOf(d: Date): string {
  const day = (d.getDay() + 6) % 7;
  return new Date(d.getTime() - day * 24 * 3_600_000).toLocaleDateString("en-CA");
}
function addDays(dateStr: string, n: number): string {
  return new Date(new Date(`${dateStr}T12:00:00`).getTime() + n * 24 * 3_600_000).toLocaleDateString("en-CA");
}

export default function AvailabilityPage() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [locationId, setLocationId] = useState("");
  const [weekStart, setWeekStart] = useState(mondayOf(new Date()));
  const [cov, setCov] = useState<Coverage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const m = await api<Meta>("/api/meta");
        setMeta(m);
        const saved = localStorage.getItem("builder.locationId");
        setLocationId(m.locations.find((l) => l.id === saved)?.id ?? m.locations[0]?.id ?? "");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load");
      }
    })();
  }, []);

  const load = useCallback(async () => {
    if (!locationId) return;
    setLoading(true);
    try {
      setCov(await api<Coverage>(`/api/coverage?locationId=${encodeURIComponent(locationId)}&weekStart=${weekStart}`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load availability");
    } finally {
      setLoading(false);
    }
  }, [locationId, weekStart]);

  useEffect(() => {
    void load();
  }, [load]);

  const warnings = cov
    ? cov.areas.flatMap((a) =>
        a.days
          .map((d) => ({ level: d.level, msg: describeDay(a.name, d) }))
          .filter((w): w is { level: CoverageLevel; msg: string } => w.msg !== null),
      )
    : [];

  return (
    <>
      <Nav squareEnv={meta?.squareEnv} />
      <main id="main" className="mx-auto max-w-screen-2xl space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold">Availability</h1>
          <select className="input" aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            {meta?.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1">
            <button className="btn-secondary" aria-label="Previous week" onClick={() => setWeekStart(addDays(weekStart, -7))}>
              ‹
            </button>
            <button className="btn-secondary" onClick={() => setWeekStart(mondayOf(new Date()))}>
              This week
            </button>
            <button className="btn-secondary" aria-label="Next week" onClick={() => setWeekStart(addDays(weekStart, 7))}>
              ›
            </button>
            <span className="ml-2 text-sm text-zinc-500">
              Week of {new Date(`${weekStart}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
            </span>
          </div>
          {loading && <span className="text-xs text-zinc-500">loading…</span>}
          <Link href="/requests" className="ml-auto text-sm text-zinc-500 hover:underline">
            Time-off requests →
          </Link>
        </div>

        {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

        {cov && cov.areas.length === 0 && (
          <div className="card p-6 text-center text-sm text-zinc-500">
            This location has no work areas yet. <Link href="/areas" className="underline">Create them on the Areas page</Link>{" "}
            and tag staff to them on the Roster page.
          </div>
        )}

        {cov && cov.areas.length > 0 && (
          <>
            <Summary cov={cov} />

            {warnings.length > 0 && (
              <div className="card space-y-1 p-3 text-sm">
                {warnings.map((w) => (
                  <div key={w.msg} className={LEVEL_STYLE[w.level].text}>
                    <WarningMark severity={w.level === "short" ? "red" : "warn"} /> {w.msg}
                  </div>
                ))}
              </div>
            )}

            {cov.areas.map((area) => (
              <AreaGrid key={area.areaId} area={area} cov={cov} />
            ))}

            {cov.untagged.length > 0 && (
              <div className="text-xs text-zinc-500">
                Not counted — assigned to this location but tagged to no area:{" "}
                {cov.untagged.map((e) => e.name).join(", ")}.{" "}
                <Link href="/roster" className="underline">
                  Tag them on the Roster page
                </Link>
                .
              </div>
            )}

            <Legend />
          </>
        )}
      </main>
    </>
  );
}

/** Area × day matrix — the at-a-glance view. */
function Summary({ cov }: { cov: Coverage }) {
  return (
    <div className="card overflow-x-auto">
      <div className="grid min-w-[860px]" style={{ gridTemplateColumns: "11rem repeat(7, minmax(6.5rem, 1fr))" }}>
        <div className="border-b border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-500">Coverage</div>
        {cov.dates.map((d, i) => (
          <div key={d} className="border-b border-l border-zinc-200 px-2 py-2 text-xs font-semibold">
            {DAY_LABELS[i]} <span className="font-normal text-zinc-500">{fmtDate(d)}</span>
          </div>
        ))}
        {cov.areas.map((area) => (
          <SummaryRow key={area.areaId} area={area} />
        ))}
      </div>
    </div>
  );
}

function SummaryRow({ area }: { area: AreaCoverage }) {
  return (
    <>
      <a
        href={`#area-${area.areaId}`}
        className="border-b border-zinc-100 px-3 py-2 text-sm font-medium hover:underline"
        title={
          area.fromSlots
            ? "People needed each day = that day's role slots (Roles page)"
            : `Minimum ${area.min} available per day (set on the Areas page)`
        }
      >
        {area.name}
        <span className="ml-1 text-xs font-normal text-zinc-500">{area.fromSlots ? "needs = slots" : `min ${area.min}`}</span>
      </a>
      {area.days.map((d) => (
        <div key={d.date} className="border-b border-l border-zinc-100 p-1">
          <DayBadge day={d} />
        </div>
      ))}
    </>
  );
}

function DayBadge({ day }: { day: AreaCoverage["days"][number] }) {
  const s = LEVEL_STYLE[day.level];
  const tip = [
    `${day.available} could work, ${day.min} needed`,
    day.partial ? `${day.partial} only part of the day` : null,
    day.pendingOut ? `${day.pendingOut} with a pending time-off request` : null,
    day.unknown ? `${day.unknown} with no availability set in Square (counted, not confirmed)` : null,
    s.label,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className={`rounded border px-2 py-1 text-center ${s.box}`} title={tip}>
      <span className={`text-sm font-semibold ${s.text}`}>{day.available}</span>
      <span className="text-[11px] text-zinc-600"> / {day.min}</span>
      {day.pendingOut > 0 && <span className="ml-1 text-[11px] text-amber-700">−{day.pendingOut}?</span>}
      {day.unknown > 0 && <span className="ml-1 text-[11px] text-zinc-600" title="no availability set in Square">{day.unknown} unset</span>}
    </div>
  );
}

/** Builder-style grid for one area: people down, days across. */
function AreaGrid({ area, cov }: { area: AreaCoverage; cov: Coverage }) {
  const people = cov.employees.filter((e) => area.employeeIds.includes(e.id));
  return (
    <div id={`area-${area.areaId}`} className="card overflow-x-auto scroll-mt-16">
      <div className="grid min-w-[980px]" style={{ gridTemplateColumns: "11rem repeat(7, minmax(7.5rem, 1fr))" }}>
        <div className="border-b border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-500">
          {area.name} · {people.length} tagged
        </div>
        {area.days.map((d, i) => (
          <div key={d.date} className="border-b border-l border-zinc-200 px-2 py-2">
            <div className="mb-1 text-xs font-semibold">
              {DAY_LABELS[i]} <span className="font-normal text-zinc-500">{fmtDate(d.date)}</span>
            </div>
            <DayBadge day={d} />
          </div>
        ))}
        {people.map((p) => (
          <PersonRow key={p.id} name={p.name} dates={cov.dates} cells={cov.cells[p.id]} />
        ))}
        {people.length === 0 && (
          <div className="col-span-8 px-3 py-4 text-center text-sm text-zinc-500">
            Nobody is tagged to this area yet.
          </div>
        )}
      </div>
    </div>
  );
}

function PersonRow({ name, dates, cells }: { name: string; dates: string[]; cells: Record<string, CoverageCell> }) {
  return (
    <>
      <div className="truncate border-b border-zinc-100 px-3 py-1.5 text-sm">{name}</div>
      {dates.map((d) => {
        const c = cells[d];
        const s = CELL_STYLE[c.state];
        return (
          <div key={d} className="border-b border-l border-zinc-100 p-1">
            <div className={`rounded px-2 py-1 text-xs ${s.cls}`} title={c.notes.join("\n") || s.label}>
              <div className="font-medium">{s.label}</div>
              {c.state !== "available" &&
                c.notes.map((n) => (
                  <div key={n} className="truncate text-[11px]">
                    {n}
                  </div>
                ))}
            </div>
          </div>
        );
      })}
    </>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
      {Object.values(CELL_STYLE).map((s) => (
        <span key={s.label} className={`rounded px-2 py-0.5 ${s.cls}`}>
          {s.label}
        </span>
      ))}
      <span className="mx-2">·</span>
      {Object.values(LEVEL_STYLE).map((s) => (
        <span key={s.label} className={`rounded border px-2 py-0.5 ${s.box} ${s.text}`}>
          {s.label}
        </span>
      ))}
      <span className="ml-2">
        Count = people who could work at least part of the day, per their availability in Square. &quot;−1?&quot; = would drop if
        pending time off is approved. &quot;3 unset&quot; = counted but have set no availability in Square yet.
      </span>
    </div>
  );
}
