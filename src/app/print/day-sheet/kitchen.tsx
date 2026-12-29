"use client";

import { useContext, type ReactNode } from "react";
import { fmtTime, localTime, type Bundle } from "../../builder/types";
import { dayRows, fromMin, toMin, type DayWindow } from "../../builder/timeline";
import { listRemove } from "@/lib/day-sheet/edit";
import type { DaySheetDay, SideSection, Sidework } from "@/lib/day-sheet/types";
import { Editable, FocusCtx, lines } from "./sheet";


/** Printed bold on the spreadsheet. */
const STRONG = /^(lock all doors|double check areas are clean)$/i;
const DENOMS = ["Pennies", "Nickels", "Dimes", "Quarters", "Rolled Coins", "1", "5", "10", "20", "50", "100", "TOTAL"];
const DRAWER = [
  ["Open Drawer", "250"],
  ["Cash Sales (+)", ""],
  ["Adjustment", ""],
  ["Actual Deposit", ""],
];

/** Whole hours around the day's shifts; 6a–4p when nobody is scheduled. */
function hoursFor(spans: Array<[number, number]>): DayWindow {
  if (spans.length === 0) return { startMin: 6 * 60, endMin: 16 * 60 };
  return {
    startMin: Math.floor(Math.min(...spans.map((s) => s[0])) / 60) * 60,
    endMin: Math.ceil(Math.max(...spans.map((s) => s[1])) / 60) * 60,
  };
}

/** The day's people as bars placed by time. Managers go on the "Manager:" line, which has no break box. */
function schedule(bundle: Bundle | undefined, date: string | undefined) {
  if (!bundle || !date) return { managers: [], bars: [], win: hoursFor([]) };
  const tz = bundle.location.timezone;
  const all = dayRows(bundle, date).flatMap((r) =>
    r.shifts.map((s) => ({
      id: s.id,
      open: !r.employeeId,
      name: r.employeeId ? r.name : "OPEN — needs someone",
      job: bundle.jobs.find((j) => j.id === s.squareJobId)?.title ?? "",
      from: toMin(localTime(s.startAt, tz)),
      to: toMin(localTime(s.endAt, tz), true),
    })),
  );
  const isManager = (x: (typeof all)[number]) => !x.open && /^manager$/i.test(x.job);
  const bars = all.filter((x) => !isManager(x));
  return { managers: all.filter(isManager), bars, win: hoursFor(bars.map((x) => [x.from, x.to])) };
}

const span = (from: number, to: number) => `${fmtTime(fromMin(from))}–${fmtTime(fromMin(to % (24 * 60)))}`;

export function KitchenPage({
  weekday,
  date,
  dateLabel,
  day,
  bundle,
  onChange,
}: {
  weekday: string;
  date?: string;
  dateLabel?: string;
  day: DaySheetDay;
  bundle?: Bundle;
  onChange?: (next: DaySheetDay) => void;
}) {
  const focus = useContext(FocusCtx);
  const edit = !!onChange;
  const side: Sidework = day.sidework ?? { open: [], sections: [], close: [] };
  const setSide = (patch: Partial<Sidework>) => onChange?.({ ...day, sidework: { ...side, ...patch } });
  const setSection = (i: number, s: SideSection) => setSide({ sections: side.sections.map((x, j) => (j === i ? s : x)) });
  const { managers, bars, win } = schedule(bundle, date);
  const at = (min: number) => ((min - win.startMin) / (win.endMin - win.startMin)) * 100;
  const hours: number[] = [];
  for (let m = win.startMin; m < win.endMin; m += 60) hours.push(m);

  const notes = lines("notes", day.notes, onChange && ((v) => onChange({ ...day, notes: v })), focus, "Notes heading");
  const orderList = (key: "delivered" | "placed", heading: string) => {
    const items = day.orders[key];
    const l = lines(key, items, onChange && ((v) => onChange({ ...day, orders: { ...day.orders, [key]: v } })), focus, "Order");
    if (!edit && items.length === 0) return null;
    return (
      <div className="ks-orders">
        <u>{heading}</u>
        {items.map((_, i) => (
          <div key={i} className="ds-item ks-order">
            <span className="ds-text">{l.text(i)}</span>
            {l.del(i)}
          </div>
        ))}
        {l.add("order")}
      </div>
    );
  };
  const tasks = (id: string, items: string[], set: (v: string[]) => void): ReactNode => {
    const l = lines(id, items, edit ? set : undefined, focus, "Task");
    return (
      <div className="ks-tasks ds-cell">
        {items.map((t, i) => (
          <div key={i} className="ds-item ks-task">
            <span className="ks-check" />
            <span className={STRONG.test(t) ? "ds-text ks-strong" : "ds-text"}>{l.text(i)}</span>
            {l.del(i)}
          </div>
        ))}
        {l.add("task")}
      </div>
    );
  };
  const heading = (id: string, value: string, set: (v: string) => void): ReactNode =>
    edit ? <Editable id={id} value={value} placeholder="Who" onChange={set} /> : value;

  return (
    <section className={edit ? "ds-page ks-page ds-editing" : "ds-page ks-page"}>
      <div className="ks-top">
        <aside className="ks-left">
          <div className="ks-weekday">{weekday}</div>
          <div className="ks-date">
            <b>DATE:</b> {dateLabel}
          </div>
          <div className="ks-notes">
            {day.notes.map((_, i) => (
              <div key={i} className="ds-label ks-note">
                {notes.text(i)}
                {notes.del(i)}
              </div>
            ))}
            {notes.add("notes heading")}
          </div>
        </aside>
        <div className="ks-shifts">
          <div className="ks-hours">
            {hours.map((m) => (
              <span key={m} style={{ left: `${at(m)}%` }}>
                {fmtTime(fromMin(m))}
              </span>
            ))}
          </div>
          <div className="ks-first">
            <div className="ks-manager">
              Manager: <b>{managers.map((m) => m.name).join(", ")}</b>{" "}
              <small>{managers.map((m) => span(m.from, m.to)).join(", ")}</small>
            </div>
            <b>Cross off the &ldquo;B&rdquo; when you&apos;re done your break!</b>
          </div>
          {edit ? (
            <div className="ks-ph">Shift bars — filled in from the schedule when you print</div>
          ) : (
            bars.map((x) => (
              <div key={x.id} className="ks-row">
                <div className="ks-bar" style={{ left: `${at(x.from)}%`, width: `${at(x.to) - at(x.from)}%` }}>
                  <span className={x.open ? "ks-who ds-open" : "ks-who"}>
                    <b>{x.name}</b>
                    {x.job && ` · ${x.job}`} <small>{span(x.from, x.to)}</small>
                  </span>
                  <span className="ks-b">B</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="ks-side">
        <aside className="ks-left">
          <div className="ks-h2">Orders</div>
          {orderList("delivered", "To be Delivered:")}
          {orderList("placed", "To be Placed:")}
        </aside>
        <div className="ks-col">
          <div className="ks-head">
            <div>Open</div>
          </div>
          {tasks("open", side.open, (v) => setSide({ open: v }))}
        </div>
        <div className="ks-col ks-mid">
          {side.sections.map((s, i) => (
            <div key={i} className="ks-section">
              <div className="ks-head ds-label">
                <div>{heading(`sec${i}`, s.title, (v) => setSection(i, { ...s, title: v }))}</div>
                {s.rightTitle !== undefined && (
                  <div>{heading(`sec${i}r`, s.rightTitle, (v) => setSection(i, { ...s, rightTitle: v }))}</div>
                )}
                {edit && (
                  <button
                    type="button"
                    className="ds-x"
                    title="Remove this section"
                    onClick={() =>
                      confirm(`Remove ${s.title || "this section"} and its tasks from this day?`) &&
                      setSide({ sections: listRemove(side.sections, i) })
                    }
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="ks-two">
                {tasks(`sec${i}-left`, s.left, (v) => setSection(i, { ...s, left: v }))}
                {(edit || s.right.length > 0 || s.rightTitle !== undefined) &&
                  tasks(`sec${i}-right`, s.right, (v) => setSection(i, { ...s, right: v }))}
              </div>
            </div>
          ))}
          {edit && (
            <button
              type="button"
              className="ds-add"
              onClick={() => setSide({ sections: [...side.sections, { title: "", left: [], right: [] }] })}
            >
              + section
            </button>
          )}
        </div>
        <div className="ks-col">
          <div className="ks-head">
            <div>Close</div>
          </div>
          {tasks("close", side.close, (v) => setSide({ close: v }))}
        </div>
      </div>

      <div className="ks-till">
        <div className="ks-band">Till</div>
        <div className="ks-till-grid">
          {["Open", "Close"].map((when) => (
            <CountTable key={when} title={when} rows={DENOMS} />
          ))}
          <div className="ks-drawer">
            {DRAWER.map(([label, value]) => (
              <div key={label} className="ks-drawer-row">
                <span>{label}</span>
                <span>{value}</span>
              </div>
            ))}
            <div className="ks-drawer-notes">Notes</div>
          </div>
        </div>
        <div className="ks-remind">Leads: record the deposit before you lock up.</div>
        <div className="ks-band">Safe</div>
        <div className="ks-till-grid">
          {["Open", "Close"].map((when) => (
            <CountTable key={when} title={when} rows={["Total"]} />
          ))}
          <div className="ks-tips">Cash Tips:</div>
        </div>
      </div>
    </section>
  );
}

function CountTable({ title, rows }: { title: string; rows: string[] }) {
  return (
    <table>
      <thead>
        <tr>
          <th colSpan={2}>{title}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r}>
            <th>{r === "TOTAL" ? <b>{r}</b> : r}</th>
            <td />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const KITCHEN_CSS = `
@page { size: letter portrait; margin: 0.3in; }
.ks-page { width: 7.9in; height: 10.35in; padding: 0; gap: 0; border: 2px solid #000; font-size: 9pt; }
.ks-left { box-sizing: border-box; width: 1.3in; flex-shrink: 0; background: #dbdbdb; border-right: 1.5px solid #000; padding: 0 5px; }
.ks-top { display: flex; flex: 1; min-height: 0; }
.ks-top .ks-left { display: flex; flex-direction: column; }
.ks-weekday { font-size: 12pt; font-weight: 800; text-align: center; text-transform: uppercase; line-height: 0.3in; }
.ks-date { font-size: 9.5pt; }
.ks-notes { flex: 1; margin-top: 0.3in; }
.ks-note { font-size: 10pt; font-weight: 400; margin-bottom: 0.5in; }
.ks-shifts { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.ks-hours { position: relative; height: 0.3in; background: #d9d9d9; border-bottom: 1px solid #a1a1aa; flex-shrink: 0; }
.ks-hours span { position: absolute; bottom: 2px; padding-left: 2px; border-left: 1px solid #71717a; font-size: 7.5pt; line-height: 1; }
.ks-first { display: flex; align-items: center; gap: 12px; margin: 0.07in 0.1in 0.03in 0.3in; flex-shrink: 0; }
.ks-first > b { flex: 1; font-size: 9.5pt; text-align: center; }
.ks-manager { box-sizing: border-box; width: 3.3in; height: 0.27in; border: 1.5px solid #000; background: #d9d9d9; padding: 3px 5px; white-space: nowrap; overflow: hidden; }
.ks-row { position: relative; flex: 1; min-height: 0.24in; max-height: 0.42in; }
.ks-bar { position: absolute; top: 50%; transform: translateY(-50%); box-sizing: border-box; height: 0.24in; display: flex; background: #ccc; border: 1px solid #52525b; }
.ks-who { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; padding: 2px 5px; font-size: 9pt; }
.ks-page small { font-size: 7.5pt; color: #3f3f46; }
.ks-b { width: 0.25in; flex-shrink: 0; border-left: 1px solid #52525b; display: flex; align-items: center; justify-content: center; font-size: 8.5pt; }
.ks-ph { flex: 1; display: flex; align-items: center; justify-content: center; color: #71717a; font-style: italic; }
.ks-side { display: flex; flex-shrink: 0; min-height: 2.35in; border-top: 1.5px solid #000; }
.ks-h2 { font-size: 11pt; font-weight: 800; line-height: 0.28in; }
.ks-orders { margin-bottom: 0.14in; font-size: 9pt; }
.ks-orders > u { font-weight: 800; white-space: nowrap; }
.ks-order { font-size: 10pt; margin: 3px 0; }
.ks-col { width: 1.7in; flex-shrink: 0; }
.ks-mid { width: auto; flex: 1; min-width: 0; border: solid #000; border-width: 0 1.5px; }
.ks-head { position: relative; display: flex; align-items: center; min-height: 0.28in; background: #d9d9d9; border-bottom: 1.5px solid #000; text-align: center; font-size: 11pt; font-weight: 800; text-transform: none; letter-spacing: 0; color: #000; }
.ks-head > div { flex: 1; }
.ks-section + .ks-section > .ks-head { border-top: 1.5px solid #000; background: #e5e5e5; }
.ks-two { display: flex; }
.ks-two > .ks-tasks { flex: 1; min-width: 0; }
.ks-task { font-size: 8.5pt; line-height: 1.1; margin: 0; min-height: 0.29in; align-items: center; gap: 4px; }
.ks-check { width: 0.23in; align-self: stretch; flex-shrink: 0; border: solid #000; border-width: 0 1px 1px 0; }
.ks-tasks + .ks-tasks .ks-check { border-left-width: 1px; }
.ks-strong { font-weight: 800; }
.ks-till { flex-shrink: 0; border-top: 1.5px solid #000; }
.ks-band { background: #e5e5e5; text-align: center; font-weight: 800; font-size: 11pt; line-height: 0.22in; border-bottom: 1.5px solid #000; }
.ks-till-grid { display: grid; grid-template-columns: 1fr 1fr 0.9fr; }
.ks-till-grid table { border-collapse: collapse; width: 100%; }
.ks-till-grid th, .ks-till-grid td { border: 1px solid #71717a; height: 0.2in; padding: 0 4px; font-weight: 400; font-size: 9pt; text-align: center; }
.ks-till-grid tbody th { width: 1in; background: #e5e5e5; }
.ks-drawer { display: flex; flex-direction: column; border-left: 1px solid #000; }
.ks-drawer-row { display: flex; height: 0.38in; border-bottom: 1px solid #71717a; }
.ks-drawer-row > span { flex: 1; display: flex; align-items: center; justify-content: center; text-align: center; }
.ks-drawer-row > span:first-child { background: #f0f0f0; border-right: 1px solid #71717a; }
.ks-drawer-notes { flex: 1; text-align: center; padding-top: 3px; }
.ks-remind { text-align: center; font-weight: 800; font-size: 10.5pt; line-height: 0.27in; border: solid #000; border-width: 1.5px 0; }
.ks-tips { text-align: center; font-weight: 800; padding-top: 4px; border-left: 1px solid #000; }
@media print { .ks-page, .ks-page * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
.ks-page.ds-editing { height: auto; min-height: 10.35in; background: linear-gradient(#fff, #fff) top / 100% calc(10.35in + 1px) no-repeat, #fecaca; }
.ks-page.ds-editing .ks-top { min-height: 2.9in; }
`;
