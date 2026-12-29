"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Nav from "../ui/Nav";
import { api } from "../ui/api";

interface Employee {
  id: string;
  displayName: string;
  email: string | null;
  status: string;
  maxHoursPerWeek: number | null;
  minHoursPerWeek: number | null;
  preferredHoursPerWeek: number | null;
  freeTags: string[] | null;
  needsTagging: boolean;
  assignedLocationIds: string[] | null;
  assignmentType: string | null;
}
interface Area {
  id: number;
  locationId: string;
  name: string;
  archived: boolean;
}
interface Wage {
  employeeId: string;
  jobTitle: string;
  hourlyRateCents: number | null;
}
interface Tag {
  employeeId: string;
  workAreaId: number;
}
interface Position {
  id: number;
  name: string;
  color: string;
  archived: boolean;
}
interface SyncRun {
  kind: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  summary?: Record<string, unknown>;
}

export default function RosterPage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [wages, setWages] = useState<Wage[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  const [skills, setSkills] = useState<Array<{ employeeId: string; positionId: number }>>([]);
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [sync, setSync] = useState<Record<string, SyncRun>>({});
  const [squareEnv, setSquareEnv] = useState<string>();
  const [editing, setEditing] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  // "all" | "untagged" | a location id — where people work = their area tags
  const [fLocation, setFLocation] = useState("all");
  useEffect(() => {
    try {
      const saved = localStorage.getItem("roster.location");
      if (saved) setFLocation(saved);
    } catch {}
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("roster.location", fLocation);
    } catch {}
  }, [fLocation]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [roster, meta] = await Promise.all([
      api<{
        employees: Employee[];
        tags: Tag[];
        wages: Wage[];
        areas: Area[];
        positions: Position[];
        employeePositions: Array<{ employeeId: string; positionId: number }>;
        sync: Record<string, SyncRun>;
      }>("/api/roster"),
      api<{
        locations: Array<{ id: string; name: string }>;
        squareEnv: string;
        manager: { locationIds: string[] | null };
      }>("/api/meta"),
    ]);
    setEmployees(roster.employees);
    setTags(roster.tags);
    setPositions(roster.positions ?? []);
    setSkills(roster.employeePositions ?? []);
    setWages(roster.wages);
    setAreas(roster.areas.filter((a) => !a.archived));
    setSync(roster.sync);
    setLocations(meta.locations);
    setIsAdmin(!meta.manager.locationIds || meta.manager.locationIds.length === 0);
    setSquareEnv(meta.squareEnv);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  // Deep link from the Builder ("?employee=<id>"): open that panel + scroll once.
  const deepLinkDone = useRef(false);
  useEffect(() => {
    if (deepLinkDone.current || employees.length === 0) return;
    const target = new URLSearchParams(window.location.search).get("employee");
    if (!target) return;
    const emp = employees.find((e) => e.id === target);
    if (!emp) return;
    deepLinkDone.current = true;
    if (emp.status !== "ACTIVE") setShowInactive(true);
    setEditing(target);
    setTimeout(
      () => document.getElementById(`emp-${target}`)?.scrollIntoView({ behavior: "smooth", block: "center" }),
      120,
    );
  }, [employees]);

  const tagsByEmployee = useMemo(() => {
    const m = new Map<string, number[]>();
    for (const t of tags) m.set(t.employeeId, [...(m.get(t.employeeId) ?? []), t.workAreaId]);
    return m;
  }, [tags]);
  const wagesByEmployee = useMemo(() => {
    const m = new Map<string, Wage[]>();
    for (const w of wages) m.set(w.employeeId, [...(m.get(w.employeeId) ?? []), w]);
    return m;
  }, [wages]);
  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a])), [areas]);

  async function syncNow() {
    setSyncing(true);
    setError(null);
    try {
      await api("/api/sync/square", { method: "POST" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  const lastSync = sync.square;
  // Where someone works: the locations of their area tags. Square's assigned
  // locations put some people everywhere (Toast merge), so they're only the
  // fallback for people with no area tags yet.
  const locationsOf = (e: Employee): Set<string> => {
    const tagged = (tagsByEmployee.get(e.id) ?? []).map((id) => areaById.get(id)?.locationId).filter((l): l is string => !!l);
    if (tagged.length) return new Set(tagged);
    if (e.assignmentType === "ALL_CURRENT_AND_FUTURE_LOCATIONS") return new Set();
    return new Set(e.assignedLocationIds ?? []);
  };
  const visible = employees
    .filter((e) => showInactive || e.status === "ACTIVE")
    .filter((e) =>
      fLocation === "all"
        ? true
        : fLocation === "untagged"
          ? (tagsByEmployee.get(e.id) ?? []).length === 0
          : locationsOf(e).has(fLocation),
    );
  const needTagging = visible.filter((e) => e.status === "ACTIVE" && e.needsTagging).length;

  return (
    <>
      <Nav squareEnv={squareEnv} />
      <main id="main" className="mx-auto max-w-screen-2xl space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold">Roster</h1>
          <span className="text-sm text-zinc-500">
            {visible.length} employees{needTagging > 0 && (
              <span className="ml-2 badge bg-amber-100 text-amber-800">{needTagging} need area tags</span>
            )}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <select
              className="input"
              value={fLocation}
              onChange={(e) => setFLocation(e.target.value)}
              aria-label="Location"
              title="Where people work, by their area tags"
            >
              <option value="all">All locations</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
              <option value="untagged">Not tagged to any area</option>
            </select>
            <span className="text-xs text-zinc-500">{visible.length} shown</span>
            <label className="flex items-center gap-1.5 text-sm text-zinc-500">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
              Show inactive
            </label>
            {lastSync && (
              <span className="text-xs text-zinc-500" title={lastSync.error ?? ""}>
                Last sync: {new Date(lastSync.startedAt).toLocaleString()}{" "}
                {lastSync.status === "error" ? "❌" : lastSync.status === "ok" ? "✓" : "…"}
              </span>
            )}
            <button className="btn-secondary" onClick={syncNow} disabled={syncing}>
              {syncing ? "Syncing…" : "Sync now"}
            </button>
            <button className="btn-primary" onClick={() => setAddOpen((v) => !v)}>
              {addOpen ? "Close" : "+ Add employee"}
            </button>
          </div>
        </div>

        {addOpen && (
          <AddEmployeePanel
            locations={locations}
            onClose={() => setAddOpen(false)}
            onAdded={async () => {
              setAddOpen(false);
              await load();
            }}
          />
        )}

        {lastSync?.status === "error" && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            Last Square sync failed: {lastSync.error}
          </div>
        )}
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>
        )}

        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                <th className="px-3 py-2">Employee</th>
                <th className="px-3 py-2">Jobs (from Square)</th>
                <th className="px-3 py-2">Area tags</th>
                <th className="px-3 py-2" title="Hours per week: min · preferred · max">Hours/wk</th>
                <th className="px-3 py-2" title="Positions this person can work (Register, Barista, Toast…)">Positions</th>
                <th className="px-3 py-2">Tags</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {visible.map((e) => (
                <RosterRow
                  key={e.id}
                  employee={e}
                  wages={wagesByEmployee.get(e.id) ?? []}
                  tagIds={tagsByEmployee.get(e.id) ?? []}
                  positions={positions.filter((p) => !p.archived)}
                  positionIds={skills.filter((k) => k.employeeId === e.id).map((k) => k.positionId)}
                  areaById={areaById}
                  areas={areas}
                  locations={locations}
                  isAdmin={isAdmin}
                  editing={editing === e.id}
                  onEdit={() => setEditing(editing === e.id ? null : e.id)}
                  onSaved={() => {
                    setEditing(null);
                    void load();
                  }}
                  onReload={load}
                />
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-zinc-500">
          Names, jobs, and wages sync from Square (read-only here). Area tags, max hours, and free
          tags are app-native.
        </p>
      </main>
    </>
  );
}

function RosterRow({
  employee,
  wages,
  tagIds,
  positions,
  positionIds,
  areaById,
  areas,
  locations,
  isAdmin,
  editing,
  onEdit,
  onSaved,
  onReload,
}: {
  employee: Employee;
  wages: Wage[];
  tagIds: number[];
  positions: Position[];
  positionIds: number[];
  areaById: Map<number, Area>;
  areas: Area[];
  locations: Array<{ id: string; name: string }>;
  isAdmin: boolean;
  editing: boolean;
  onEdit: () => void;
  onSaved: () => void;
  onReload: () => Promise<void>;
}) {
  const [selected, setSelected] = useState<number[]>(tagIds);
  const [canDo, setCanDo] = useState<number[]>(positionIds);
  const [maxHours, setMaxHours] = useState<string>(employee.maxHoursPerWeek?.toString() ?? "");
  const [minHours, setMinHours] = useState<string>(employee.minHoursPerWeek?.toString() ?? "");
  const [prefHours, setPrefHours] = useState<string>(employee.preferredHoursPerWeek?.toString() ?? "");
  const [error, setError] = useState<string | null>(null);
  const [freeTags, setFreeTags] = useState((employee.freeTags ?? []).join(", "));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSelected(tagIds);
    setCanDo(positionIds);
    setMaxHours(employee.maxHoursPerWeek?.toString() ?? "");
    setMinHours(employee.minHoursPerWeek?.toString() ?? "");
    setPrefHours(employee.preferredHoursPerWeek?.toString() ?? "");
    setError(null);
    setFreeTags((employee.freeTags ?? []).join(", "));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/employees/${employee.id}`, {
        method: "PATCH",
        json: {
          workAreaIds: selected,
          positionIds: canDo,
          maxHoursPerWeek: maxHours === "" ? null : Number(maxHours),
          minHoursPerWeek: minHours === "" ? null : Number(minHours),
          preferredHoursPerWeek: prefHours === "" ? null : Number(prefHours),
          freeTags: freeTags.split(",").map((t) => t.trim()).filter(Boolean),
        },
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <tr
        id={`emp-${employee.id}`}
        className={`scroll-mt-20 border-b border-zinc-100 ${editing ? "bg-amber-50/40" : ""} ${employee.status !== "ACTIVE" ? "opacity-50" : ""}`}
      >
        <td className="px-3 py-2">
          <div className="font-medium">{employee.displayName}</div>
          <div className="text-xs text-zinc-500">{employee.email}</div>
          <div className="mt-0.5 text-[11px] text-zinc-500">
            {employee.assignmentType === "ALL_CURRENT_AND_FUTURE_LOCATIONS" ||
            ((employee.assignedLocationIds ?? []).length === 0 && employee.assignmentType == null)
              ? "All locations"
              : `${(employee.assignedLocationIds ?? [])
                  .map((id) => locations.find((l) => l.id === id)?.name ?? "other")
                  .join(", ")}`}
          </div>
        </td>
        <td className="px-3 py-2 text-xs text-zinc-600">
          {wages.length === 0
            ? "—"
            : wages.map((w) => (
                <div key={w.jobTitle}>
                  {w.jobTitle}
                  {w.hourlyRateCents != null && ` · $${(w.hourlyRateCents / 100).toFixed(2)}/hr`}
                </div>
              ))}
        </td>
        <td className="px-3 py-2">
          {employee.needsTagging && employee.status === "ACTIVE" ? (
            <span className="badge bg-amber-100 text-amber-800">needs area tags</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {tagIds.map((id) => {
                const a = areaById.get(id);
                return a ? (
                  <span key={id} className="badge bg-sky-100 text-sky-800">
                    {a.name}
                  </span>
                ) : null;
              })}
            </div>
          )}
        </td>
        <td className="px-3 py-2 text-sm tabular-nums" title="min · preferred · max hours per week">
          {employee.minHoursPerWeek == null && employee.preferredHoursPerWeek == null && employee.maxHoursPerWeek == null
            ? "—"
            : `${employee.minHoursPerWeek ?? "–"} · ${employee.preferredHoursPerWeek ?? "–"} · ${employee.maxHoursPerWeek ?? "–"}`}
        </td>
        <td className="px-3 py-2">
          <div className="flex flex-wrap gap-1">
            {positions
              .filter((p) => positionIds.includes(p.id))
              .map((p) => (
                <span key={p.id} className="badge border border-zinc-200" style={{ borderLeft: `3px solid ${p.color}` }}>
                  {p.name}
                </span>
              ))}
          </div>
        </td>
        <td className="px-3 py-2 text-xs text-zinc-500">{(employee.freeTags ?? []).join(", ")}</td>
        <td className="px-3 py-2 text-right">
          <button className="btn-secondary" onClick={onEdit}>
            {editing ? "Close" : "Edit"}
          </button>
        </td>
      </tr>
      {editing && (
        <tr className="border-b border-zinc-100 bg-zinc-50">
          <td colSpan={7} className="px-3 py-3">
            <div className="flex flex-wrap items-start gap-6">
              <div>
                <span className="label">Work areas</span>
                <div className="flex flex-wrap gap-4">
                  {locations.map((loc) => {
                    const locAreas = areas.filter((a) => a.locationId === loc.id);
                    if (locAreas.length === 0) return null;
                    return (
                      <div key={loc.id}>
                        <div className="text-xs font-semibold text-zinc-600">{loc.name}</div>
                        {locAreas.map((a) => (
                          <label key={a.id} className="flex items-center gap-1.5 text-sm">
                            <input
                              type="checkbox"
                              checked={selected.includes(a.id)}
                              onChange={(e) =>
                                setSelected((prev) =>
                                  e.target.checked ? [...prev, a.id] : prev.filter((x) => x !== a.id),
                                )
                              }
                            />
                            {a.name}
                          </label>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
              {positions.length > 0 && (
                <div>
                  <span className="label">Positions they can work</span>
                  <div className="flex flex-col">
                    {positions.map((p) => (
                      <label key={p.id} className="flex items-center gap-1.5 text-sm">
                        <input
                          type="checkbox"
                          checked={canDo.includes(p.id)}
                          onChange={(e) => setCanDo((prev) => (e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)))}
                        />
                        {p.name}
                      </label>
                    ))}
                  </div>
                </div>
              )}
              <label className="block">
                <span className="label">Min hours/week</span>
                <input
                  className="input w-24"
                  type="number"
                  min={0}
                  max={80}
                  value={minHours}
                  onChange={(e) => setMinHours(e.target.value)}
                  placeholder="none"
                />
              </label>
              <label className="block">
                <span className="label">Preferred hours/week</span>
                <input
                  className="input w-24"
                  type="number"
                  min={0}
                  max={80}
                  value={prefHours}
                  onChange={(e) => setPrefHours(e.target.value)}
                  placeholder="none"
                />
              </label>
              <label className="block">
                <span className="label">Max hours/week</span>
                <input
                  className="input w-24"
                  type="number"
                  min={0}
                  max={80}
                  value={maxHours}
                  onChange={(e) => setMaxHours(e.target.value)}
                  placeholder="none"
                />
              </label>
              <label className="block">
                <span className="label">Free tags (comma-separated)</span>
                <input
                  className="input w-64"
                  value={freeTags}
                  onChange={(e) => setFreeTags(e.target.value)}
                  placeholder="opener, keyholder"
                />
              </label>
              <button className="btn-primary mt-5" onClick={save} disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
              {error && <div className="mt-6 text-sm text-red-700">{error}</div>}
            </div>
            <SquareLocationsEditor
              employee={employee}
              locations={locations}
              isAdmin={isAdmin}
              onReload={onReload}
            />
          </td>
        </tr>
      )}
    </>
  );
}

function AddEmployeePanel({
  locations,
  onClose,
  onAdded,
}: {
  locations: Array<{ id: string; name: string }>;
  onClose: () => void;
  onAdded: () => Promise<void>;
}) {
  const [locationId, setLocationId] = useState(locations[0]?.id ?? "");
  const [candidates, setCandidates] = useState<
    Array<{ id: string; displayName: string; currentLocations: string[] }>
  >([]);
  const [employeeId, setEmployeeId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCandidates = useCallback(async (loc: string) => {
    if (!loc) return;
    setError(null);
    try {
      const res = await api<{
        candidates: Array<{ id: string; displayName: string; currentLocations: string[] }>;
      }>(`/api/employees/available?locationId=${encodeURIComponent(loc)}`);
      setCandidates(res.candidates);
      setEmployeeId("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load employees");
    }
  }, []);

  useEffect(() => {
    void loadCandidates(locationId);
  }, [locationId, loadCandidates]);

  return (
    <div className="card space-y-3 p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Add employee to a roster</h2>
        <span className="text-xs text-zinc-500">Pushes the location assignment to Square</span>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="label">Location</span>
          <select className="input" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Employee (not on this roster)</span>
          <select className="input min-w-64" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">select…</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.displayName}
                {c.currentLocations.length > 0 ? ` — currently ${c.currentLocations.join(", ")}` : ""}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn-primary"
          disabled={busy || !employeeId || !locationId}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await api(`/api/employees/${employeeId}/locations`, {
                method: "POST",
                json: { add: locationId },
              });
              await onAdded();
            } catch (e) {
              setError(e instanceof Error ? e.message : "Failed");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Adding…" : "Add to roster"}
        </button>
        <button className="btn-secondary" onClick={onClose} disabled={busy}>
          Cancel
        </button>
      </div>
      {candidates.length === 0 && !error && (
        <p className="text-xs text-zinc-500">Every active employee is already on this roster.</p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}

/**
 * Edit which Square locations an employee is assigned to and push the change
 * back to Square. Distinct from the app-native "Save" above because it writes
 * to Square's live roster.
 */
function SquareLocationsEditor({
  employee,
  locations,
  isAdmin,
  onReload,
}: {
  employee: Employee;
  locations: Array<{ id: string; name: string }>;
  isAdmin: boolean;
  onReload: () => Promise<void>;
}) {
  const isAll =
    employee.assignmentType === "ALL_CURRENT_AND_FUTURE_LOCATIONS" ||
    ((employee.assignedLocationIds ?? []).length === 0 && employee.assignmentType == null);
  const accessibleIds = new Set(locations.map((l) => l.id));
  const hiddenCount = (employee.assignedLocationIds ?? []).filter((id) => !accessibleIds.has(id)).length;

  const [checked, setChecked] = useState<string[]>(
    (employee.assignedLocationIds ?? []).filter((id) => accessibleIds.has(id)),
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    setChecked((employee.assignedLocationIds ?? []).filter((id) => accessibleIds.has(id)));
    setMsg(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee.id]);

  async function push(body: {
    locationIds?: string[];
    allLocations?: boolean;
    add?: string;
    remove?: string;
  }) {
    setBusy(true);
    setMsg(null);
    try {
      await api(`/api/employees/${employee.id}/locations`, { method: "POST", json: body });
      setMsg({ kind: "ok", text: "Pushed to Square ✓" });
      await onReload();
    } catch (e) {
      setMsg({ kind: "err", text: e instanceof Error ? e.message : "Failed" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 border-t border-zinc-200 pt-3">
      <span className="label">
        Square locations <span className="font-normal text-zinc-500">— writes to Square&apos;s roster</span>
      </span>

      {isAll && !isAdmin ? (
        <p className="text-sm text-zinc-500">
          Assigned to <strong>all locations</strong> in Square. Only an all-locations admin can
          change this.
        </p>
      ) : (
        <>
          {isAll && (
            <p className="mb-1 text-xs text-amber-700">
              Currently assigned to <strong>all locations</strong>. Checking specific locations below
              and saving will restrict this employee to only those.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-4">
            {locations.map((l) => {
              const on = checked.includes(l.id);
              return (
                <span key={l.id} className="flex items-center gap-1.5 text-sm">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(e) =>
                        setChecked((prev) =>
                          e.target.checked ? [...prev, l.id] : prev.filter((x) => x !== l.id),
                        )
                      }
                    />
                    {l.name}
                  </label>
                  {on && (employee.assignedLocationIds ?? []).includes(l.id) && (
                    <button
                      className="cursor-pointer text-[11px] text-red-700 hover:underline disabled:opacity-50"
                      title={`Remove ${employee.displayName} from ${l.name} (pushes to Square)`}
                      disabled={busy}
                      onClick={() => push({ remove: l.id })}
                    >
                      remove
                    </button>
                  )}
                </span>
              );
            })}
            <button className="btn-secondary" onClick={() => push({ locationIds: checked })} disabled={busy}>
              {busy ? "Pushing…" : "Update Square"}
            </button>
            {isAdmin && !isAll && (
              <button
                className="text-xs text-zinc-500 hover:underline cursor-pointer"
                onClick={() => push({ allLocations: true })}
                disabled={busy}
                title="Assign to all current and future locations"
              >
                set to all locations
              </button>
            )}
          </div>
          {hiddenCount > 0 && (
            <p className="mt-1 text-xs text-zinc-500">
              + {hiddenCount} other location{hiddenCount === 1 ? "" : "s"} you don&apos;t manage (kept
              unchanged).
            </p>
          )}
          {msg && (
            <p className={`mt-1 text-xs ${msg.kind === "ok" ? "text-emerald-700" : "text-red-700"}`}>
              {msg.text}
            </p>
          )}
        </>
      )}
    </div>
  );
}
