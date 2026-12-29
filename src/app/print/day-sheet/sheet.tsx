"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { fmtTime, localTime, type Bundle } from "../../builder/types";
import { dayRows, fromMin, hourTicks, pct, roleLabels, toMin, windowFor } from "../../builder/timeline";
import { listInsert, listRemove, listSet } from "@/lib/day-sheet/edit";
import type { DaySheet, DaySheetDay, DutyStation } from "@/lib/day-sheet/types";

/**
 * The day sheet's two pages, shared by the print page and the checklist editor
 * so the editor is the printed sheet. Give a page `onChange` and its text turns
 * click-to-type in place (inside <SheetEditing>); without it the page is the print.
 */

export function longDate(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

// ---------- in-place editing ----------

interface Focus {
  id: string | null;
  request: (id: string | null) => void;
}
export const FocusCtx = createContext<Focus>({ id: null, request: () => {} });

/** Lets Enter and Backspace move the cursor to the line they create or leave. */
export function SheetEditing({ children }: { children: ReactNode }) {
  const [id, setId] = useState<string | null>(null);
  return <FocusCtx.Provider value={{ id, request: setId }}>{children}</FocusCtx.Provider>;
}

/** One line of sheet text, typed into where it prints. Enter = new line below; Backspace on an empty line removes it. */
export function Editable(props: {
  id: string;
  value: string;
  placeholder: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  onEmptyBackspace?: () => void;
}) {
  const { id, value, placeholder, onChange, onEnter, onEmptyBackspace } = props;
  const ref = useRef<HTMLSpanElement>(null);
  const focus = useContext(FocusCtx);
  // Uncontrolled text: write it only when it differs, so typing never moves the cursor.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.textContent !== value) el.textContent = value;
  }, [value]);
  useEffect(() => {
    const el = ref.current;
    if (!el || focus.id !== id) return;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    focus.request(null);
  }, [focus, id]);
  return (
    <span
      ref={ref}
      className="ds-edit"
      role="textbox"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      data-ph={placeholder}
      onInput={(e) => onChange(e.currentTarget.textContent ?? "")}
      onPaste={(e) => {
        e.preventDefault();
        document.execCommand("insertText", false, e.clipboardData.getData("text/plain").replace(/\s*\n\s*/g, " "));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onEnter?.();
        } else if (e.key === "Backspace" && !e.currentTarget.textContent && onEmptyBackspace) {
          e.preventDefault();
          onEmptyBackspace();
        }
      }}
    />
  );
}

/** A list printed one item per line: plain text when printing, editable lines with remove/add when editing. */
export function lines(base: string, items: string[], onChange: ((v: string[]) => void) | undefined, focus: Focus, placeholder: string) {
  if (!onChange) return { text: (i: number): ReactNode => items[i], del: (_i: number): ReactNode => null, add: (_label: string): ReactNode => null };
  const insert = (i: number) => {
    onChange(listInsert(items, i));
    focus.request(`${base}:${i}`);
  };
  const remove = (i: number) => {
    onChange(listRemove(items, i));
    if (i > 0) focus.request(`${base}:${i - 1}`);
  };
  return {
    text: (i: number): ReactNode => (
      <Editable
        id={`${base}:${i}`}
        value={items[i]}
        placeholder={placeholder}
        onChange={(v) => onChange(listSet(items, i, v))}
        onEnter={() => insert(i + 1)}
        onEmptyBackspace={() => remove(i)}
      />
    ),
    del: (i: number): ReactNode => (
      <button type="button" className="ds-x" title="Remove this line" onClick={() => remove(i)}>
        ×
      </button>
    ),
    add: (label: string): ReactNode => (
      <button type="button" className="ds-add" onClick={() => insert(items.length)}>
        + {label}
      </button>
    ),
  };
}

// ---------- front page ----------

const COLS = ["opening", "dayOpener", "dayCloser", "closing"] as const;

export function SheetFront({
  title,
  sub,
  day,
  timeline,
  onChange,
}: {
  title: string;
  sub: string;
  day: DaySheetDay;
  timeline: ReactNode;
  onChange?: (next: DaySheetDay) => void;
}) {
  const focus = useContext(FocusCtx);
  const edit = !!onChange;
  const set = (patch: Partial<DaySheetDay>) => onChange?.({ ...day, ...patch });
  const setStation = (i: number, st: DutyStation) => set({ stations: day.stations.map((s, j) => (j === i ? st : s)) });
  const notes = lines("notes", day.notes, edit ? (v) => set({ notes: v }) : undefined, focus, "Box title");
  const delivered = lines("delivered", day.orders.delivered, edit ? (v) => set({ orders: { ...day.orders, delivered: v } }) : undefined, focus, "Delivery");
  const placed = lines("placed", day.orders.placed, edit ? (v) => set({ orders: { ...day.orders, placed: v } }) : undefined, focus, "Order");
  const showDelivered = edit || day.orders.delivered.length > 0;
  const showPlaced = edit || day.orders.placed.length > 0;

  return (
    <section className={edit ? "ds-page ds-editing" : "ds-page"}>
      <header className="ds-head">
        <div>
          <div className="ds-day">{title}</div>
          <div className="ds-sub">{sub}</div>
        </div>
        {(day.zone || edit) && (
          <div className="ds-zone">
            <span>Deep clean today</span>
            {edit ? <Editable id="zone" value={day.zone} placeholder="Area" onChange={(v) => set({ zone: v })} /> : day.zone}
          </div>
        )}
      </header>

      {timeline}

      <div className="ds-lower">
        {/* duty checklist */}
        <table className="ds-duties">
          <thead>
            <tr>
              <th className="ds-st">
                {edit && (
                  <button
                    type="button"
                    className="ds-add"
                    onClick={() => {
                      set({ stations: [...day.stations, { name: "", opening: [], dayOpener: [], dayCloser: [], closing: [] }] });
                      focus.request(`st${day.stations.length}`);
                    }}
                  >
                    + station
                  </button>
                )}
              </th>
              <th>Opening</th>
              <th>During the day — opener</th>
              <th>During the day — closer</th>
              <th>Closing</th>
            </tr>
          </thead>
          <tbody>
            {day.stations.map((st, si) => (
              <tr key={si}>
                <th className="ds-st">
                  {edit ? (
                    <>
                      <Editable id={`st${si}`} value={st.name} placeholder="Station" onChange={(v) => setStation(si, { ...st, name: v })} />
                      <button
                        type="button"
                        className="ds-x"
                        title={`Remove ${st.name || "this station"}`}
                        onClick={() => confirm(`Remove ${st.name || "this station"} and its tasks from this day?`) && set({ stations: listRemove(day.stations, si) })}
                      >
                        ×
                      </button>
                    </>
                  ) : (
                    st.name
                  )}
                </th>
                {COLS.map((k) => {
                  const items = st[k];
                  const l = lines(`st${si}-${k}`, items, edit ? (v) => setStation(si, { ...st, [k]: v }) : undefined, focus, "Task");
                  return (
                    <td key={k} className={edit ? "ds-cell" : undefined}>
                      {items.length > 0 && <span className="ds-ini">init.</span>}
                      {items.map((_, j) => (
                        <div key={j} className="ds-item">
                          <span className="ds-check" />
                          <span className="ds-text">{l.text(j)}</span>
                          {l.del(j)}
                        </div>
                      ))}
                      {l.add("task")}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>

        {/* notes + orders */}
        <aside className="ds-side">
          {day.notes.map((_, i) => (
            <div key={i} className="ds-note">
              <div className="ds-label">
                {notes.text(i)}
                {notes.del(i)}
              </div>
            </div>
          ))}
          {notes.add("notes box")}
          {(showDelivered || showPlaced) && (
            <div className="ds-orders">
              {showDelivered && (
                <>
                  <div className="ds-label">Delivered — received &amp; put away</div>
                  {day.orders.delivered.map((_, i) => (
                    <div key={i} className="ds-item">
                      <span className="ds-check" />
                      <span className="ds-text">{delivered.text(i)}</span>
                      <span className="ds-init">____</span>
                      {delivered.del(i)}
                    </div>
                  ))}
                  {delivered.add("delivery")}
                </>
              )}
              {showPlaced && (
                <>
                  <div className="ds-label" style={{ marginTop: 4 }}>
                    Orders to place
                  </div>
                  {day.orders.placed.map((_, i) => (
                    <div key={i} className="ds-item">
                      <span className="ds-check" />
                      <span className="ds-text">{placed.text(i)}</span>
                      <span className="ds-init">____</span>
                      {placed.del(i)}
                    </div>
                  ))}
                  {placed.add("order")}
                </>
              )}
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}

/** The day's shifts as a timeline, with blank rows to write in (at least 10 rows). */
export function SheetTimeline({ bundle, date }: { bundle: Bundle; date: string }) {
  const tz = bundle.location.timezone;
  const rows = dayRows(bundle, date);
  const win = windowFor(rows, tz);
  const roles = roleLabels(bundle);
  const ticks = hourTicks(win);
  const blankRows = Math.max(1, 10 - rows.reduce((n, r) => n + r.shifts.length, 0));

  return (
    <div className="ds-tl">
      <div className="ds-tl-row ds-tl-scale">
        <div className="ds-tl-name" />
        <div className="ds-tl-lane">
          {ticks.map((m) => (
            <span key={m} className={`ds-tick ${m === win.startMin ? "ds-tick-first" : ""}`} style={{ left: `${pct(m, win)}%` }}>
              {m < win.endMin ? fmtTime(fromMin(m)) : ""}
            </span>
          ))}
        </div>
        <div className="ds-tl-b">Break</div>
      </div>
      {rows.flatMap((r) =>
        r.shifts.map((s) => {
          const a = toMin(localTime(s.startAt, tz));
          const b = toMin(localTime(s.endAt, tz), true);
          const job = bundle.jobs.find((j) => j.id === s.squareJobId)?.title;
          const role = roles.get(s.id);
          return (
            <div key={s.id} className="ds-tl-row">
              <div className={`ds-tl-name ${r.employeeId ? "" : "ds-open"}`}>{r.employeeId ? r.name : "OPEN — needs someone"}</div>
              <div className="ds-tl-lane ds-grid" style={gridStyle(win.endMin - win.startMin)}>
                <div className="ds-bar" style={{ left: `${pct(a, win)}%`, width: `${pct(b, win) - pct(a, win)}%` }}>
                  <span>
                    <b>
                      {fmtTime(fromMin(a))}–{fmtTime(fromMin(b % (24 * 60)))}
                    </b>{" "}
                    {[role, job].filter(Boolean).join(" · ")}
                  </span>
                </div>
              </div>
              <div className="ds-tl-b">
                <span className="ds-box" />
              </div>
            </div>
          );
        }),
      )}
      {Array.from({ length: blankRows }, (_, i) => (
        <div key={`blank-${i}`} className="ds-tl-row">
          <div className="ds-tl-name ds-write">Name:</div>
          <div className="ds-tl-lane ds-grid" style={gridStyle(win.endMin - win.startMin)} />
          <div className="ds-tl-b">
            <span className="ds-box" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Stand-in for the timeline in the editor: same height as a printed day with up to 9 shifts. */
export function TimelinePlaceholder() {
  return (
    <div className="ds-tl ds-tl-ph">
      <span>Shift timeline — filled in from the schedule when you print</span>
    </div>
  );
}

/** Light half-hour gridlines across a lane, so times can be read and written in. */
function gridStyle(spanMin: number): React.CSSProperties {
  const half = 100 / (spanMin / 30);
  return {
    backgroundImage: `repeating-linear-gradient(to right, #d4d4d8 0, #d4d4d8 1px, transparent 1px, transparent ${half}%)`,
  };
}

// ---------- back page ----------

const DENOMS = ["Other", "20s", "10s", "5s", "1s", "Rolled coins", "Quarters", "Dimes", "Nickels", "Pennies", "Subtotal"];

export function SheetBack({ sheet, title, onChange }: { sheet: DaySheet; title: string; onChange?: (back: DaySheet["back"]) => void }) {
  const focus = useContext(FocusCtx);
  const edit = !!onChange;
  const { back } = sheet;
  const setBack = (patch: Partial<DaySheet["back"]>) => onChange?.({ ...back, ...patch });
  const steps = lines("steps", back.depositSteps, edit ? (v) => setBack({ depositSteps: v }) : undefined, focus, "Step");
  const fridges = lines("fridges", back.fridges, edit ? (v) => setBack({ fridges: v }) : undefined, focus, "Fridge or freezer");

  return (
    <section className={edit ? "ds-page ds-back ds-editing" : "ds-page ds-back"}>
      <header className="ds-head">
        <div className="ds-day">{title}</div>
      </header>
      <div className="ds-back-grid">
        <div>
          <div className="ds-h">Cash management</div>
          <div className="ds-cash">
            {(["Open", "Close"] as const).map((when) => (
              <table key={when} className="ds-table">
                <thead>
                  <tr>
                    <th colSpan={3} className="ds-left">
                      {when} — Name: ____________
                    </th>
                  </tr>
                  <tr>
                    <th />
                    <th>Safe</th>
                    <th>Drawer</th>
                  </tr>
                </thead>
                <tbody>
                  {DENOMS.map((d) => (
                    <tr key={d}>
                      <th className="ds-left">{d}</th>
                      <td>$</td>
                      <td>$</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
            <table className="ds-table">
              <thead>
                <tr>
                  <th colSpan={2} className="ds-left">
                    Deposit
                  </th>
                </tr>
              </thead>
              <tbody>
                {["Open drawer", "Cash sales (+)", "Payouts", "Adjustment", "Actual deposit"].map((d) => (
                  <tr key={d}>
                    <th className="ds-left">{d}</th>
                    <td>$</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={2} className="ds-left ds-notes-cell">
                    Notes:
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {(edit || back.depositSteps.length > 0) && (
            <ol className="ds-steps">
              {back.depositSteps.map((_, i) => (
                <li key={i}>
                  {steps.text(i)}
                  {steps.del(i)}
                </li>
              ))}
            </ol>
          )}
          {steps.add("deposit step")}
        </div>
        {(edit || back.fridges.length > 0) && (
          <div>
            <div className="ds-h">Fridge temps</div>
            <table className="ds-table ds-fridge">
              <thead>
                <tr>
                  <th />
                  <th>Open</th>
                  <th>Close</th>
                </tr>
              </thead>
              <tbody>
                {back.fridges.map((_, i) => (
                  <tr key={i}>
                    <th className="ds-left">
                      {fridges.text(i)}
                      {fridges.del(i)}
                    </th>
                    <td />
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
            {fridges.add("fridge or freezer")}
          </div>
        )}
      </div>
    </section>
  );
}

export const DAY_SHEET_CSS = `
@page { size: letter landscape; margin: 0.3in; }
.ds-root { background: #e4e4e7; min-height: 100vh; color: #000; font-family: ui-sans-serif, system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif; }
.ds-toolbar { position: sticky; top: 0; z-index: 10; display: flex; align-items: center; gap: 16px; padding: 10px 16px; background: #fff; border-bottom: 1px solid #d4d4d8; color: #18181b; }
.ds-page { box-sizing: border-box; width: 10.4in; height: 7.9in; margin: 16px auto; padding: 0.12in; background: #fff; overflow: hidden; display: flex; flex-direction: column; gap: 6px; font-size: 9pt; }
.ds-head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #000; padding-bottom: 4px; }
.ds-day { font-size: 16pt; font-weight: 800; text-transform: uppercase; letter-spacing: 0.02em; }
.ds-sub { font-size: 9pt; color: #3f3f46; }
.ds-zone { text-align: right; font-size: 14pt; font-weight: 800; text-transform: uppercase; }
.ds-zone span:not(.ds-edit) { display: block; font-size: 7.5pt; font-weight: 600; color: #52525b; letter-spacing: 0.06em; }
.ds-tl { border: 1px solid #000; }
.ds-tl-row { display: flex; height: 0.23in; border-bottom: 1px solid #a1a1aa; }
.ds-tl-row:last-child { border-bottom: none; }
.ds-tl-scale { height: 0.2in; background: #f4f4f5; border-bottom: 1px solid #000; }
.ds-tl-name { width: 1.35in; flex-shrink: 0; padding: 0 6px; display: flex; align-items: center; font-weight: 700; border-right: 1px solid #000; white-space: nowrap; overflow: hidden; }
.ds-open { color: #b91c1c; font-style: italic; }
.ds-write { font-weight: 400; color: #52525b; }
.ds-tl-lane { position: relative; flex: 1; }
.ds-tick { position: absolute; top: 3px; transform: translateX(-50%); font-size: 7pt; color: #3f3f46; }
.ds-tick-first { transform: translateX(2px); }
.ds-tl-b { width: 0.45in; flex-shrink: 0; border-left: 1px solid #000; display: flex; align-items: center; justify-content: center; font-size: 7pt; color: #3f3f46; }
.ds-box { width: 0.17in; height: 0.17in; border: 1px solid #000; }
.ds-bar { position: absolute; top: 2px; bottom: 2px; background: #d4d4d8; border: 1px solid #52525b; border-radius: 3px; padding: 0 5px; display: flex; align-items: center; white-space: nowrap; overflow: hidden; font-size: 8pt; }
.ds-lower { flex: 1; min-height: 0; display: flex; gap: 8px; }
.ds-duties { flex: 1; border-collapse: collapse; table-layout: fixed; align-self: flex-start; }
.ds-duties th, .ds-duties td { border: 1px solid #000; padding: 2px 4px; vertical-align: top; text-align: left; }
.ds-duties thead th { background: #e4e4e7; font-size: 8pt; }
.ds-duties th.ds-st { width: 0.65in; background: #e4e4e7; font-size: 8.5pt; }
.ds-item { display: flex; align-items: flex-start; gap: 4px; line-height: 1.2; font-size: 7.4pt; margin: 0.5px 0; }
.ds-check { width: 8px; height: 8px; border: 1px solid #000; flex-shrink: 0; margin-top: 1.5px; }
.ds-text { flex: 1; }
.ds-init { color: #71717a; }
.ds-ini { float: right; margin: 0 0 2px 4px; width: 0.42in; border-bottom: 1px solid #000; font-size: 6pt; color: #71717a; line-height: 1.6; }
.ds-side { width: 2.3in; flex-shrink: 0; display: flex; flex-direction: column; gap: 6px; }
.ds-note { border: 1px solid #000; min-height: 0.5in; flex: 1; padding: 2px 4px; }
.ds-orders { border: 1px solid #000; padding: 3px 4px; }
.ds-label { font-size: 7.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #27272a; }
.ds-h { font-size: 11pt; font-weight: 800; text-transform: uppercase; margin-bottom: 4px; }
.ds-back-grid { display: grid; grid-template-columns: 1fr 2.6in; gap: 16px; }
.ds-cash { display: grid; grid-template-columns: 1fr 1fr 1.1fr; gap: 8px; align-items: start; }
.ds-table { width: 100%; border-collapse: collapse; }
.ds-table th, .ds-table td { border: 1px solid #000; padding: 3px 5px; height: 0.26in; font-size: 8.5pt; text-align: left; }
.ds-table thead th { background: #e4e4e7; }
.ds-left { text-align: left; }
.ds-notes-cell { height: 1.2in !important; vertical-align: top; }
.ds-fridge td { width: 0.9in; }
.ds-steps { margin: 10px 0 0 18px; padding: 0; font-size: 9pt; line-height: 1.5; list-style: decimal; }
@media print {
  .ds-root { background: none; }
  .ds-page { margin: 0; break-after: page; page-break-after: always; }
  .ds-bar { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .ds-tl-scale, .ds-duties thead th, .ds-duties th.ds-st, .ds-table thead th { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}

/* ---- editor only: the same page, grown to fit, with click-to-type text ---- */
.ds-editing { height: auto; min-height: 7.9in; overflow: visible;
  /* white for one sheet of paper; anything below it turns red — it would be cut off when printed */
  background: linear-gradient(#fff, #fff) top / 100% calc(7.9in + 1px) no-repeat, #fecaca; }
.ds-editing .ds-item, .ds-editing th, .ds-editing .ds-label, .ds-editing li, .ds-editing .ds-cell { position: relative; }
.ds-edit { display: block; min-height: 1.15em; cursor: text; outline: none; border-radius: 2px; }
.ds-edit:hover { background: #fef9c3; }
.ds-edit:focus { background: #fef08a; box-shadow: 0 0 0 1px #ca8a04; }
.ds-edit:empty::before { content: attr(data-ph); color: #a1a1aa; font-style: italic; font-weight: 400; text-transform: none; }
.ds-x { position: absolute; top: -2px; right: -3px; display: none; width: 13px; height: 13px; border: 1px solid #fca5a5; border-radius: 50%; background: #fff; color: #b91c1c; font: 700 9px/1 ui-sans-serif, system-ui; cursor: pointer; padding: 0; }
.ds-editing :is(.ds-item, th, .ds-label, li):hover > .ds-x { display: block; }
.ds-add { border: 0; background: none; padding: 0; color: #2563eb; font: 600 7pt ui-sans-serif, system-ui; text-transform: none; letter-spacing: 0; cursor: pointer; opacity: 0.6; }
.ds-add:hover { opacity: 1; text-decoration: underline; }
/* "+ task" sits in the cell's corner, so the editor keeps the printed row heights */
.ds-cell > .ds-add { position: absolute; right: 3px; bottom: 1px; opacity: 0; }
.ds-cell:hover > .ds-add { opacity: 0.8; }
.ds-cell > .ds-add:only-child { opacity: 0.6; }
.ds-tl-ph { height: calc(0.2in + 10 * 0.23in + 2px); display: flex; align-items: center; justify-content: center; color: #71717a; font-size: 10pt; font-style: italic; background: repeating-linear-gradient(to bottom, #fafafa 0, #fafafa 0.23in, #e4e4e7 0.23in, #e4e4e7 calc(0.23in + 1px)); }
`;
