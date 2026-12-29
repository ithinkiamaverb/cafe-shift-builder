"use client";

import { useCallback, useEffect, useState } from "react";
import Nav from "../ui/Nav";
import { api } from "../ui/api";
import { DEFAULT_MIN_COVERAGE } from "@/lib/coverage";

interface Area {
  id: number;
  locationId: string;
  name: string;
  color: string;
  defaultSquareJobId: string | null;
  weeklyBudgetCents: number | null;
  minCoverage: number | null;
  squareJobIds: string[] | null;
  archived: boolean;
}
interface Job {
  id: string;
  title: string;
}
interface Location {
  id: string;
  name: string;
  targetLaborPct: number | null;
}

export default function AreasPage() {
  const [areas, setAreas] = useState<Area[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [squareEnv, setSquareEnv] = useState<string>();
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const meta = await api<{ locations: Location[]; jobs: Job[]; squareEnv: string }>("/api/meta");
    const res = await api<{ areas: Area[] }>("/api/areas");
    setLocations(meta.locations);
    setJobs(meta.jobs);
    setSquareEnv(meta.squareEnv);
    setAreas(res.areas.filter((a) => !a.archived));
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  return (
    <>
      <Nav squareEnv={squareEnv} />
      <main id="main" className="mx-auto max-w-screen-lg space-y-6 p-4">
        <div>
          <h1 className="text-xl font-bold">Work Areas</h1>
          <p className="text-sm text-zinc-500">
            Areas are app-native (Square has locations and jobs, but no area concept). The builder
            scopes by area; each area maps to a default Square job for publishing.
          </p>
        </div>
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>
        )}
        {locations.length === 0 && (
          <div className="card p-6 text-sm text-zinc-500">
            No locations yet — run a Square sync from the Roster page first.
          </div>
        )}
        {locations.map((loc) => (
          <LocationAreas
            key={loc.id}
            location={loc}
            areas={areas.filter((a) => a.locationId === loc.id)}
            jobs={jobs}
            onChanged={load}
          />
        ))}
      </main>
    </>
  );
}

function LocationAreas({
  location,
  areas,
  jobs,
  onChanged,
}: {
  location: Location;
  areas: Area[];
  jobs: Job[];
  onChanged: () => Promise<void>;
}) {
  const [adding, setAdding] = useState(false);

  return (
    <section className="card p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-semibold">{location.name}</h2>
        <TargetLaborInput location={location} onChanged={onChanged} />
        <button className="btn-secondary" onClick={() => setAdding(true)}>
          + Add area
        </button>
      </div>
      {areas.length === 0 && !adding && (
        <p className="text-sm text-zinc-500">No areas yet — e.g. “Front of House”, “Kitchen”, “Bar”.</p>
      )}
      <div className="space-y-2">
        {areas.map((a) => (
          <AreaRow key={a.id} area={a} jobs={jobs} onChanged={onChanged} />
        ))}
        {adding && (
          <AreaForm
            jobs={jobs}
            onCancel={() => setAdding(false)}
            onSave={async (data) => {
              await api("/api/areas", { method: "POST", json: { ...data, locationId: location.id } });
              setAdding(false);
              await onChanged();
            }}
          />
        )}
      </div>
    </section>
  );
}

function TargetLaborInput({
  location,
  onChanged,
}: {
  location: Location;
  onChanged: () => Promise<void>;
}) {
  const [value, setValue] = useState(location.targetLaborPct?.toString() ?? "");
  const [saved, setSaved] = useState(false);

  useEffect(() => setValue(location.targetLaborPct?.toString() ?? ""), [location.targetLaborPct]);

  return (
    <label className="mr-auto flex items-center gap-1.5 text-sm text-zinc-600">
      Target labor
      <input
        className="input w-16"
        type="number"
        min={1}
        max={99}
        placeholder="—"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={async () => {
          const pct = value === "" ? null : Number(value);
          if (pct === (location.targetLaborPct ?? null)) return;
          await api(`/api/locations/${location.id}`, {
            method: "PATCH",
            json: { targetLaborPct: pct },
          });
          setSaved(true);
          setTimeout(() => setSaved(false), 1500);
          await onChanged();
        }}
      />
      % {saved && <span className="text-emerald-700">✓</span>}
      <span
        className="cursor-help text-zinc-500"
        title="Colors the builder's day headers: scheduled cost vs projected sales (5-week average). Green at/below target, amber within 3 points, red beyond."
      >
        ?
      </span>
    </label>
  );
}

function AreaRow({ area, jobs, onChanged }: { area: Area; jobs: Job[]; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <AreaForm
        jobs={jobs}
        initial={area}
        onCancel={() => setEditing(false)}
        onSave={async (data) => {
          await api(`/api/areas/${area.id}`, { method: "PATCH", json: data });
          setEditing(false);
          await onChanged();
        }}
        onArchive={async () => {
          if (!confirm(`Archive area "${area.name}"? Its schedules stay in history.`)) return;
          await api(`/api/areas/${area.id}`, { method: "DELETE" });
          await onChanged();
        }}
      />
    );
  }
  const job = jobs.find((j) => j.id === area.defaultSquareJobId);
  return (
    <div className="flex items-center gap-3 rounded-md border border-zinc-200 px-3 py-2">
      <span className="h-4 w-4 rounded" style={{ background: area.color }} />
      <span className="font-medium">{area.name}</span>
      <span className="text-xs text-zinc-500">
        {job ? `default job: ${job.title}` : "no default job"}
        {area.weeklyBudgetCents != null && ` · budget $${(area.weeklyBudgetCents / 100).toFixed(0)}/wk`}
        {` · min ${area.minCoverage ?? DEFAULT_MIN_COVERAGE} available/day${area.minCoverage == null ? " (default)" : ""}`}
        {` · jobs: ${
          area.squareJobIds == null
            ? "any"
            : area.squareJobIds.map((id) => jobs.find((j) => j.id === id)?.title ?? "?").join(", ") || "none"
        }`}
      </span>
      <button className="btn-secondary ml-auto" onClick={() => setEditing(true)}>
        Edit
      </button>
    </div>
  );
}

function AreaForm({
  initial,
  jobs,
  onSave,
  onCancel,
  onArchive,
}: {
  initial?: Area;
  jobs: Job[];
  onSave: (data: {
    name: string;
    color: string;
    defaultSquareJobId: string | null;
    weeklyBudgetCents: number | null;
    minCoverage: number | null;
    squareJobIds: string[] | null;
  }) => Promise<void>;
  onCancel: () => void;
  onArchive?: () => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [color, setColor] = useState(initial?.color ?? "#0ea5e9");
  const [jobId, setJobId] = useState(initial?.defaultSquareJobId ?? "");
  const [budget, setBudget] = useState(
    initial?.weeklyBudgetCents != null ? String(initial.weeklyBudgetCents / 100) : "",
  );
  const [anyJob, setAnyJob] = useState(initial?.squareJobIds == null);
  const [jobIds, setJobIds] = useState<string[]>(initial?.squareJobIds ?? []);
  const [minCov, setMinCov] = useState(initial?.minCoverage != null ? String(initial.minCoverage) : "");
  const [busy, setBusy] = useState(false);

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-md border border-zinc-300 bg-zinc-50 px-3 py-2">
      <label className="block">
        <span className="label">Name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <label className="block">
        <span className="label">Color</span>
        <input type="color" className="h-9 w-12 cursor-pointer rounded border border-zinc-300" value={color} onChange={(e) => setColor(e.target.value)} />
      </label>
      <label className="block">
        <span className="label">Default Square job</span>
        <select className="input" value={jobId} onChange={(e) => setJobId(e.target.value)}>
          <option value="">— none —</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="label">Weekly budget ($, optional)</span>
        <input className="input w-28" type="number" min={0} value={budget} onChange={(e) => setBudget(e.target.value)} />
      </label>
      <label className="block">
        <span className="label" title="Availability page turns a day red when fewer people than this could work">
          Min available / day
        </span>
        <input
          className="input w-24"
          type="number"
          min={0}
          placeholder={String(DEFAULT_MIN_COVERAGE)}
          value={minCov}
          onChange={(e) => setMinCov(e.target.value)}
        />
      </label>
      <div className="w-full">
        <span className="label" title="Which Square jobs belong to this area. Pull from Square uses this to put each Square shift in the right area.">
          Square jobs in this area
        </span>
        <label className="mr-4 inline-flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={anyJob} onChange={(e) => setAnyJob(e.target.checked)} /> any job
        </label>
        {!anyJob &&
          jobs
            .filter((j) => !j.id.startsWith("DEMO_"))
            .map((j) => (
              <label key={j.id} className="mr-3 inline-flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={jobIds.includes(j.id)}
                  onChange={(e) => setJobIds((prev) => (e.target.checked ? [...prev, j.id] : prev.filter((x) => x !== j.id)))}
                />
                {j.title}
              </label>
            ))}
      </div>
      <div className="ml-auto flex gap-2">
        {onArchive && (
          <button className="btn-danger" onClick={onArchive} disabled={busy}>
            Archive
          </button>
        )}
        <button className="btn-secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button
          className="btn-primary"
          disabled={busy || !name.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await onSave({
                name: name.trim(),
                color,
                defaultSquareJobId: jobId || null,
                weeklyBudgetCents: budget === "" ? null : Math.round(Number(budget) * 100),
                minCoverage: minCov === "" ? null : Math.max(0, Math.round(Number(minCov))),
                squareJobIds: anyJob ? null : jobIds,
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}
