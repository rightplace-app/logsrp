import { useRef, useState } from "react";
import { formatLogTime } from "../lib/log-format.js";
import type { TimeRange, TimeSlice } from "../lib/log-timeline.js";

function describe(slice: TimeSlice): string {
  const total = slice.errors + slice.warnings + slice.other;
  const parts = [`${total.toLocaleString()} ${total === 1 ? "line" : "lines"}`];
  if (slice.errors) parts.push(`${slice.errors.toLocaleString()} ${slice.errors === 1 ? "error" : "errors"}`);
  if (slice.warnings) parts.push(`${slice.warnings.toLocaleString()} ${slice.warnings === 1 ? "warning" : "warnings"}`);
  return `${formatLogTime(slice.from)} · ${parts.join(", ")}`;
}

/** Lines over time. Drag across it, or click one bar, to look at that time only. */
export function LogTimeline({ slices, onSelect }: { slices: TimeSlice[]; onSelect: (range: TimeRange) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [dragStart, setDragStart] = useState<number | null>(null);
  // The same value for the release, which can come before the next render.
  const dragStartRef = useRef<number | null>(null);
  const beginDrag = (index: number | null) => {
    dragStartRef.current = index;
    setDragStart(index);
  };

  const last = slices.length - 1;
  const highest = Math.max(...slices.map((s) => s.errors + s.warnings + s.other));
  const indexAt = (clientX: number) => {
    const box = ref.current!.getBoundingClientRect();
    return Math.min(last, Math.max(0, Math.floor(((clientX - box.left) / box.width) * slices.length)));
  };
  // New lines can shorten the list between two pointer events.
  const hover = hovered === null ? null : Math.min(hovered, last);
  const start = dragStart === null ? null : Math.min(dragStart, last);
  const low = start === null || hover === null ? hover : Math.min(start, hover);
  const high = start === null || hover === null ? hover : Math.max(start, hover);

  return (
    <div className="page-resource-logs__timeline shrink-0 border-b border-border/40 px-3 pt-2 pb-1 select-none">
      <div
        ref={ref}
        role="img"
        aria-label={`Lines over time, ${formatLogTime(slices[0]!.from)} to ${formatLogTime(slices[last]!.to)}`}
        className="page-resource-logs__timeline-bars flex h-11 cursor-crosshair touch-none items-stretch"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          setHovered(indexAt(e.clientX));
          beginDrag(indexAt(e.clientX));
          try {
            // Keeps a drag that leaves the graph; without it only that is lost.
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // The pointer is already gone.
          }
        }}
        onPointerMove={(e) => setHovered(indexAt(e.clientX))}
        onPointerLeave={() => {
          if (dragStart === null) setHovered(null);
        }}
        onPointerCancel={() => {
          beginDrag(null);
          setHovered(null);
        }}
        onPointerUp={(e) => {
          if (dragStartRef.current === null) return;
          const start = Math.min(dragStartRef.current, last);
          const end = indexAt(e.clientX);
          beginDrag(null);
          setHovered(null);
          onSelect({ from: slices[Math.min(start, end)]!.from, to: slices[Math.max(start, end)]!.to });
        }}
      >
        {slices.map((slice, i) => (
          <div
            key={slice.from}
            className={`page-resource-logs__timeline-slice flex min-w-0 flex-1 flex-col justify-end px-px ${
              low !== null && high !== null && i >= low && i <= high ? "bg-foreground/[0.08]" : ""
            }`}
          >
            {(
              [
                [slice.errors, "bg-red-400"],
                [slice.warnings, "bg-yellow-400"],
                [slice.other, "bg-blue-400"],
              ] as const
            ).map(([count, color]) =>
              count > 0 ? (
                <div key={color} className={color} style={{ height: `${(count / highest) * 100}%`, minHeight: 2 }} />
              ) : null,
            )}
          </div>
        ))}
      </div>
      <div className="page-resource-logs__timeline-axis flex justify-between gap-3 pt-1 tabular-nums">
        {low === null || high === null ? (
          <>
            <span className="truncate opacity-70">{formatLogTime(slices[0]!.from)}</span>
            <span className="truncate opacity-70">{formatLogTime(slices[last]!.to)}</span>
          </>
        ) : (
          <span className="page-resource-logs__timeline-readout truncate">
            {low === high
              ? describe(slices[low]!)
              : `${formatLogTime(slices[low]!.from)} – ${formatLogTime(slices[high]!.to)}`}
          </span>
        )}
      </div>
    </div>
  );
}
