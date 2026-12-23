import { useMemo } from "react";
import type { Level } from "../state/atoms.js";
import { LEVEL_CHIP, LEVEL_COLORS, LEVEL_LABEL } from "../lib/log-levels.js";
import { formatLogTime } from "../lib/log-format.js";
import type { LogGroup, MessagePart } from "../lib/log-groups.js";
import type { KindState } from "../lib/error-alerts.js";
import { countInParts, type TimeRange } from "../lib/log-timeline.js";

const MARK: Record<Exclude<KindState, "known">, { label: string; title: string; className: string }> = {
  new: { label: "New", title: "Not seen in this log before", className: "bg-primary/10 text-primary" },
  again: { label: "Came back", title: "It was marked as resolved", className: "bg-primary/10 text-primary" },
  resolved: { label: "Resolved", title: "You are notified if it comes back", className: "bg-emerald-500/10 text-emerald-600" },
  muted: { label: "Muted", title: "You are not notified of it", className: "bg-foreground/[0.07]" },
};

const MAX_SHOWN = 300;
const BARS = 24;

export function GroupMessage({ parts }: { parts: MessagePart[] }) {
  return parts.map((part, i) =>
    typeof part === "string" ? (
      part
    ) : (
      <span
        key={i}
        title={`Changes from line to line, for example ${part.value}`}
        className="page-resource-logs__group-value rounded bg-foreground/[0.07] px-1"
      >
        {part.kind}
      </span>
    ),
  );
}

function Activity({ timestamps, from, to }: TimeRange & { timestamps: number[] }) {
  // A group can hold most of a long log, and the page renders with every new line.
  const counts = useMemo(() => countInParts(timestamps, { from, to }, BARS), [timestamps, from, to]);
  const highest = Math.max(1, ...counts);
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${BARS * 3} 18`}
      preserveAspectRatio="none"
      className="page-resource-logs__group-activity hidden h-4 w-20 shrink-0 self-center @lg:block"
    >
      {counts.map((count, i) => {
        const height = count === 0 ? 0 : Math.max(2, (count / highest) * 18);
        return <rect key={i} x={i * 3} y={18 - height} width={2} height={height} className="fill-foreground/70" />;
      })}
    </svg>
  );
}

/** One row per kind of message; a row opens its lines. */
export function LogGroups({
  groups,
  range,
  resourceId,
  markOf,
  onOpen,
  onContextMenu,
}: {
  /** Null while they are first worked out. */
  groups: LogGroup[] | null;
  range: TimeRange | null;
  resourceId: string;
  markOf: (group: LogGroup) => KindState | undefined;
  onOpen: (group: LogGroup) => void;
  onContextMenu: (event: React.MouseEvent, group: LogGroup) => void;
}) {
  if (!groups) return <div className="page-resource-logs__groups-loading px-3 py-3 opacity-70">Grouping lines...</div>;
  return (
    <div className="page-resource-logs__groups @container">
      {groups.slice(0, MAX_SHOWN).map((group) => {
        const level = group.level as Level | null;
        const chip = level ? LEVEL_CHIP[level] : undefined;
        const state = markOf(group);
        const mark = state && state !== "known" ? MARK[state] : undefined;
        return (
          <button
            key={group.key}
            type="button"
            onClick={() => onOpen(group)}
            onContextMenu={(e) => onContextMenu(e, group)}
            data-rp-id={group.key}
            data-rp-type="logs.group"
            data-rp-label={group.parts.map((p) => (typeof p === "string" ? p : p.kind)).join("")}
            data-rp-source={resourceId}
            className="page-resource-logs__group flex w-full cursor-pointer items-start gap-3 border-b border-border/30 py-2 pr-3 text-left leading-relaxed hover:bg-foreground/[0.03]"
          >
            <span className="page-resource-logs__group-bar w-[3px] shrink-0 self-stretch">
              {level && level !== "INFO" && (
                <span className={`block h-full w-full rounded-full ${LEVEL_COLORS[level]}`} />
              )}
            </span>
            <span className="page-resource-logs__group-count w-12 shrink-0 text-right font-medium tabular-nums">
              {group.count.toLocaleString()}
            </span>
            <span className="page-resource-logs__group-message min-w-0 flex-1 [overflow-wrap:anywhere]">
              {mark && (
                <span title={mark.title} className={`page-resource-logs__group-mark mr-1.5 inline-block rounded px-1.5 font-medium ${mark.className}`}>
                  {mark.label}
                </span>
              )}
              {chip && (
                <span className={`mr-1.5 inline-block rounded px-1.5 font-medium ${chip}`}>{LEVEL_LABEL[level!]}</span>
              )}
              {group.sourceLabel && (
                <span className="mr-1.5 inline-block max-w-full truncate rounded border border-border px-1.5 align-bottom">
                  {group.sourceLabel}
                </span>
              )}
              {group.tags.map((tag, i) => (
                <span key={i} className="mr-1.5 inline-block rounded bg-foreground/[0.07] px-1.5">{tag}</span>
              ))}
              <GroupMessage parts={group.parts} />
            </span>
            {range && <Activity timestamps={group.timestamps} from={range.from} to={range.to} />}
            {group.lastTimestamp !== null && (
              <span title="Last seen" className="page-resource-logs__group-last shrink-0 whitespace-nowrap tabular-nums opacity-70">
                {formatLogTime(group.lastTimestamp)}
              </span>
            )}
          </button>
        );
      })}
      {groups.length > MAX_SHOWN && (
        <div className="page-resource-logs__groups-more px-3 py-2 opacity-70">
          {(groups.length - MAX_SHOWN).toLocaleString()} more groups. Search or pick a time to narrow them down.
        </div>
      )}
    </div>
  );
}
