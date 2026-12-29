"use client";

import { useDraggable } from "@dnd-kit/core";
import { fmtTime, localTime, type Job, type Shift } from "./types";
import { STAFF_VIEW_LABEL, staffView, type StaffView } from "@/lib/staff-view";

const LABEL_CLASS: Record<StaffView, string> = {
  shown: "",
  old_version: "bg-amber-200 text-amber-800",
  square_draft: "bg-sky-100 text-sky-800",
  not_sent: "bg-zinc-200 text-zinc-600",
};

export default function ShiftChip({
  shift,
  tz,
  jobs,
  selected,
  onClick,
}: {
  shift: Shift;
  tz: string;
  jobs: Job[];
  selected: boolean;
  onClick: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: shift.id,
  });
  const job = jobs.find((j) => j.id === shift.squareJobId);
  const red = shift.warnings.some((w) => w.severity === "red");
  const warn = !red && shift.warnings.length > 0;
  const view = staffView(shift);
  const label = STAFF_VIEW_LABEL[view];

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={shift.warnings.map((w) => w.message).join("\n") || undefined}
      style={{
        borderLeftColor: job?.color ?? "#6366f1",
        transform: transform ? `translate(${transform.x}px, ${transform.y}px)` : undefined,
      }}
      className={`group relative cursor-grab rounded border-l-4 bg-white px-1.5 py-1 text-xs shadow-sm hover:shadow ${
        // solid = live in Square exactly as shown; dashed = unpublished changes
        shift.status === "published"
          ? "border border-solid border-zinc-300"
          : "border border-dashed border-zinc-400"
      } ${isDragging ? "z-50 opacity-70" : ""} ${selected ? "ring-2 ring-zinc-900" : ""} ${
        red ? "bg-red-50" : warn ? "bg-amber-50" : ""
      }`}
    >
      <div className="flex items-center gap-1 font-medium">
        {fmtTime(localTime(shift.startAt, tz))}–{fmtTime(localTime(shift.endAt, tz))}
        {red && <span title="red warning">🔴</span>}
        {warn && <span title="warning">⚠️</span>}
      </div>
      <div className="flex items-center gap-1 text-[10px] text-zinc-500">
        <span className="truncate">{job?.title ?? "?"}</span>
        {view === "shown" && (
          <span className="ml-auto text-emerald-600" title="Published: staff see this shift as shown">
            ✓
          </span>
        )}
        {view === "not_sent" && label && (
          <span className={`ml-auto shrink-0 rounded px-1 ${LABEL_CLASS[view]}`} title={label.title}>
            {label.word}
          </span>
        )}
      </div>
      {label && view !== "not_sent" && (
        <div className={`mt-0.5 rounded px-1 text-[10px] leading-tight ${LABEL_CLASS[view]}`} title={label.title}>
          {label.word}
        </div>
      )}
    </div>
  );
}
