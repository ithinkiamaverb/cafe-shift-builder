"use client";

import { useCallback, useEffect, useState } from "react";
import Nav from "../ui/Nav";
import { api } from "../ui/api";

interface Position {
  id: number;
  name: string;
  color: string;
  sortOrder: number;
  archived: boolean;
}
interface Slot {
  id: number;
  workAreaId: number;
  dayType: "weekday" | "weekend";
  positionId: number;
  label: string;
  startTime: string;
  endTime: string;
  breakMin: number;
  squareJobId: string | null;
  sortOrder: number;
  daysOfWeek: number[] | null;
}
interface Meta {
  locations: Array<{ id: string; name: string }>;
  areas: Array<{ id: number; locationId: string; name: string; squareJobIds: string[] | null }>;
  jobs: Array<{ id: string; title: string }>;
  squareEnv: string;
}

/** Positions (Register, Barista, Toast…) and each area's weekday / weekend slot pattern. */
export default function PositionsPage() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [areaId, setAreaId] = useState<number | null>(null);
  const [dayType, setDayType] = useState<"weekday" | "weekend">("weekday");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadPositions = useCallback(async () => {
    setPositions((await api<{ positions: Position[] }>("/api/positions")).positions);
  }, []);
  const loadSlots = useCallback(async () => {
    if (!areaId) return setSlots([]);
    setSlots((await api<{ slots: Slot[] }>(`/api/slots?workAreaId=${areaId}`)).slots);
  }, [areaId]);

  useEffect(() => {
    void (async () => {
      const m = await api<Meta>("/api/meta");
      setMeta(m);
      let saved: number | null = null;
      try {
        saved = Number(localStorage.getItem("positions.areaId")) || null;
      } catch {}
      setAreaId(m.areas.find((a) => a.id === saved)?.id ?? m.areas[0]?.id ?? null);
      await loadPositions();
    })().catch((e) => setError(e.message));
  }, [loadPositions]);
  useEffect(() => {
    void loadSlots().catch((e) => setError(e.message));
    try {
      if (areaId) localStorage.setItem("positions.areaId", String(areaId));
    } catch {}
  }, [loadSlots, areaId]);

  const area = meta?.areas.find((a) => a.id === areaId);
  const areaJobs = (meta?.jobs ?? []).filter((j) => !j.id.startsWith("DEMO_") && (area?.squareJobIds == null || area.squareJobIds.includes(j.id)));
  const live = positions.filter((p) => !p.archived);
  const shown = slots.filter((s) => s.dayType === dayType).sort((a, b) => a.startTime.localeCompare(b.startTime) || a.sortOrder - b.sortOrder);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await Promise.all([loadPositions(), loadSlots()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    }
  }

  return (
    <>
      <Nav squareEnv={meta?.squareEnv} />
      <main id="main" className="mx-auto max-w-screen-lg space-y-6 p-4">
        <div>
          <h1 className="text-xl font-bold">Positions &amp; Slots</h1>
          <p className="text-sm text-zinc-500">
            Positions are what someone does on a shift (Register, Barista, Toast). Square jobs stay the pay rate. A slot is one
            position-shift in an area&apos;s weekday or weekend pattern — the Builder&apos;s Roles view fills them.
          </p>
        </div>
        {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

        <section className="card space-y-3 p-4">
          <h2 className="font-semibold">Positions</h2>
          <div className="flex flex-wrap gap-2">
            {live.map((p) => (
              <span key={p.id} className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3 py-1 text-sm">
                <input
                  type="color"
                  className="h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0"
                  value={p.color}
                  onChange={(e) => void run(() => api(`/api/positions/${p.id}`, { method: "PATCH", json: { color: e.target.value } }))}
                  title="Color"
                  aria-label={`Color for ${p.name}`}
                />
                {p.name}
                <button
                  className="min-h-6 min-w-6 text-xs text-zinc-500 hover:text-red-700 cursor-pointer"
                  aria-label={`Archive ${p.name}`}
                  title="Archive (slots using it keep working)"
                  onClick={() => confirm(`Archive position "${p.name}"?`) && void run(() => api(`/api/positions/${p.id}`, { method: "PATCH", json: { archived: true } }))}
                >
                  ×
                </button>
              </span>
            ))}
            <AddPosition onAdd={(name) => run(() => api("/api/positions", { method: "POST", json: { name, sortOrder: live.length } }))} />
          </div>
          <p className="text-xs text-zinc-500">Who can work each position is set per person on the Roster page.</p>
        </section>

        <section className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-semibold">Slot pattern</h2>
            <select className="input" aria-label="Location and area" value={areaId ?? ""} onChange={(e) => setAreaId(Number(e.target.value))}>
              {meta?.locations.map((l) => (
                <optgroup key={l.id} label={l.name}>
                  {meta.areas
                    .filter((a) => a.locationId === l.id)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {l.name} · {a.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <div className="flex rounded-md border border-zinc-300">
              {(["weekday", "weekend"] as const).map((d) => (
                <button
                  key={d}
                  aria-pressed={dayType === d}
                  className={`px-3 py-1.5 text-sm cursor-pointer ${dayType === d ? "bg-zinc-900 text-white" : "hover:bg-zinc-100"}`}
                  onClick={() => setDayType(d)}
                >
                  {d === "weekday" ? "Weekday (Mon–Fri)" : "Weekend (Sat–Sun)"}
                </button>
              ))}
            </div>
            {dayType === "weekend" && slots.some((s) => s.dayType === "weekday") && (
              <button
                className="btn-secondary"
                title="Add a weekend copy of every weekday slot whose label isn't already on the weekend"
                onClick={() =>
                  void run(async () => {
                    const have = new Set(slots.filter((s) => s.dayType === "weekend").map((s) => s.label));
                    for (const s of slots.filter((x) => x.dayType === "weekday" && !have.has(x.label))) {
                      await api("/api/slots", { method: "POST", json: { ...s, id: undefined, dayType: "weekend", daysOfWeek: null } });
                    }
                  })
                }
              >
                Copy weekday → weekend
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                <th className="py-2 pr-2">Label (staff see this)</th>
                <th className="py-2 pr-2">Position</th>
                <th className="py-2 pr-2">Start</th>
                <th className="py-2 pr-2">End</th>
                <th className="py-2 pr-2" title="Limit to some days; none ticked = every day">Days</th>
                <th className="py-2 pr-2">Break (min)</th>
                <th className="py-2 pr-2" title="Used only when the person has no job in this area — otherwise they keep their own pay job">
                  Fallback pay job
                </th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <SlotRow
                  key={s.id}
                  slot={s}
                  dayType={dayType}
                  positions={live}
                  jobs={areaJobs}
                  onSave={(patch) => run(() => api(`/api/slots/${s.id}`, { method: "PATCH", json: patch }))}
                  onDelete={() => run(() => api(`/api/slots/${s.id}`, { method: "DELETE" }))}
                />
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-4 text-center text-zinc-500">
                    No {dayType} slots yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
          {areaId && live.length > 0 && (
            <AddSlot
              key={dayType}
              dayType={dayType}
              positions={live}
              jobs={areaJobs}
              onAdd={(s) => run(() => api("/api/slots", { method: "POST", json: { ...s, workAreaId: areaId, dayType, sortOrder: shown.length } }))}
            />
          )}
          {live.length === 0 && <p className="text-sm text-zinc-500">Add a position first.</p>}
        </section>
      </main>
    </>
  );
}

function AddPosition({ onAdd }: { onAdd: (name: string) => Promise<void> }) {
  const [name, setName] = useState("");
  return (
    <span className="inline-flex gap-1">
      <input className="input w-36" placeholder="New position" aria-label="New position" value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn-secondary" disabled={!name.trim()} onClick={() => onAdd(name.trim()).then(() => setName(""))}>
        Add
      </button>
    </span>
  );
}

type SlotFields = Pick<Slot, "label" | "positionId" | "startTime" | "endTime" | "breakMin" | "squareJobId" | "daysOfWeek">;
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_CHIPS: Record<"weekday" | "weekend", Array<[number, string]>> = {
  weekday: [[1, "M"], [2, "T"], [3, "W"], [4, "T"], [5, "F"]],
  weekend: [[6, "Sa"], [0, "Su"]],
};

function SlotRow({
  slot,
  dayType,
  positions,
  jobs,
  onSave,
  onDelete,
}: {
  slot: Slot;
  dayType: "weekday" | "weekend";
  positions: Position[];
  jobs: Array<{ id: string; title: string }>;
  onSave: (patch: Partial<SlotFields>) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [f, setF] = useState<SlotFields>(slot);
  // Compare only the fields this row edits; the slot also carries its id, area and order.
  const dirty = (["label", "positionId", "startTime", "endTime", "breakMin", "squareJobId", "daysOfWeek"] as const).some(
    (k) => JSON.stringify(f[k]) !== JSON.stringify(slot[k]),
  );
  return (
    <tr className="border-b border-zinc-100">
      <SlotInputs f={f} setF={setF} positions={positions} jobs={jobs} dayType={dayType} />
      <td className="whitespace-nowrap py-1 text-right">
        {dirty && (
          <button className="btn-primary mr-1" onClick={() => onSave(f)}>
            Save
          </button>
        )}
        <button className="min-h-6 px-1 text-xs text-zinc-600 hover:text-red-700 cursor-pointer" onClick={() => confirm(`Remove "${slot.label}"?`) && void onDelete()}>
          remove
        </button>
      </td>
    </tr>
  );
}

function AddSlot({
  dayType,
  positions,
  jobs,
  onAdd,
}: {
  dayType: "weekday" | "weekend";
  positions: Position[];
  jobs: Array<{ id: string; title: string }>;
  onAdd: (s: SlotFields) => Promise<void>;
}) {
  const blank: SlotFields = { label: "", positionId: positions[0].id, startTime: "06:30", endTime: "13:00", breakMin: 0, squareJobId: jobs[0]?.id ?? null, daysOfWeek: null };
  const [f, setF] = useState<SlotFields>(blank);
  return (
    <div className="overflow-x-auto">
    <table className="w-full text-sm">
      <tbody>
        <tr>
          <SlotInputs f={f} setF={setF} positions={positions} jobs={jobs} dayType={dayType} placeholder="e.g. Opening Register" />
          <td className="py-1 text-right">
            <button className="btn-primary" disabled={!f.label.trim()} onClick={() => onAdd(f).then(() => setF(blank))}>
              Add slot
            </button>
          </td>
        </tr>
      </tbody>
    </table>
    </div>
  );
}

function SlotInputs({
  f,
  setF,
  positions,
  jobs,
  dayType,
  placeholder,
}: {
  f: SlotFields;
  setF: (f: SlotFields) => void;
  positions: Position[];
  jobs: Array<{ id: string; title: string }>;
  dayType: "weekday" | "weekend";
  placeholder?: string;
}) {
  const days = f.daysOfWeek ?? [];
  const toggle = (d: number) => {
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
    setF({ ...f, daysOfWeek: next.length ? next.sort() : null });
  };
  return (
    <>
      <td className="py-1 pr-2">
        <input className="input w-full" aria-label="Label" value={f.label} placeholder={placeholder} onChange={(e) => setF({ ...f, label: e.target.value })} />
      </td>
      <td className="py-1 pr-2">
        <select className="input" aria-label="Position" value={f.positionId} onChange={(e) => setF({ ...f, positionId: Number(e.target.value) })}>
          {positions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </td>
      <td className="py-1 pr-2">
        <input type="time" className="input" aria-label="Start" value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} />
      </td>
      <td className="py-1 pr-2">
        <input type="time" className="input" aria-label="End" value={f.endTime} onChange={(e) => setF({ ...f, endTime: e.target.value })} />
      </td>
      <td className="py-1 pr-2 whitespace-nowrap" title={days.length ? "Only on the ticked days" : "Every day — tick days to limit"}>
        {DAY_CHIPS[dayType].map(([d, l]) => (
          <button
            key={d}
            type="button"
            aria-label={DAY_NAMES[d]}
            aria-pressed={days.includes(d)}
            onClick={() => toggle(d)}
            className={`mr-0.5 h-6 w-6 rounded text-[11px] cursor-pointer ${
              days.length === 0 ? "bg-zinc-100 text-zinc-700" : days.includes(d) ? "bg-zinc-900 text-white" : "border border-zinc-300 text-zinc-500"
            }`}
          >
            {l}
          </button>
        ))}
      </td>
      <td className="py-1 pr-2">
        <input type="number" min={0} className="input w-20" aria-label="Break in minutes" value={f.breakMin} onChange={(e) => setF({ ...f, breakMin: Number(e.target.value) || 0 })} />
      </td>
      <td className="py-1 pr-2">
        <select className="input" aria-label="Fallback pay job" value={f.squareJobId ?? ""} onChange={(e) => setF({ ...f, squareJobId: e.target.value || null })}>
          <option value="">— none —</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
            </option>
          ))}
        </select>
      </td>
    </>
  );
}
