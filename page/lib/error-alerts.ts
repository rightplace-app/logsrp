// Which errors a person is told about. One kind of error (a group, `log-groups.ts`) is told once,
// however often it repeats; kinds that come together are told together, at most once per WINDOW_MS.
import type { AppletNotificationInput } from "@rightplace/applet-sdk/v2";

import { groupKeyOf } from "./log-groups.js";
import { isErrorLevel } from "./log-levels.js";
import type { LogLine } from "./log-lines.js";

export const WINDOW_MS = 5 * 60_000;
/** Errors of one failure come within moments of each other: the first is told with those that follow it. */
export const SETTLE_MS = 3000;
const MAX_KINDS = 2000;
const HOUR_MS = 3_600_000;

export type KindState = "known" | "new" | "again" | "resolved" | "muted";

export interface Kind {
  state: KindState;
  /** When it was last seen; for "new" and "again" when it came, for "resolved" when the person said so. */
  at: number;
  /** For "new" and "again" only. */
  count?: number;
  text?: string;
  told?: boolean;
}

/** One log the person wants to be told about. */
export interface LogAlerts {
  /** What the log held when alerts were turned on has been read: those errors are known. */
  ready: boolean;
  /** The time of the last error read. When the log is read again from its start, older ones are not new. */
  through: number;
  /** `at` of the last notification, and when it was sent. */
  toldAt: number;
  sentAt: number;
  kinds: Record<string, Kind>;
}

export type Alerts = Record<string, LogAlerts>;

export const newLogAlerts = (): LogAlerts => ({ ready: false, through: 0, toldAt: 0, sentAt: 0, kinds: {} });

/** A short name for a kind: the full one holds the message. (cyrb53) */
export function kindId(groupKey: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < groupKey.length; i++) {
    const c = groupKey.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

export const isUnseen = (kind: Kind | undefined): boolean => kind?.state === "new" || kind?.state === "again";

export const unseenCount = (log: LogAlerts | undefined): number =>
  log ? Object.values(log.kinds).filter(isUnseen).length : 0;

/**
 * Takes in lines of the log. `initial` lines are those it held when it was opened, which are read
 * again each time. The same object comes back when nothing changed.
 */
export function takeLines(log: LogAlerts, lines: LogLine[], initial: boolean, now: number): LogAlerts {
  let kinds: Record<string, Kind> | null = null;
  let through = log.through;
  const set = (id: string, kind: Kind) => {
    kinds ??= { ...log.kinds };
    kinds[id] = kind;
  };
  for (const line of lines) {
    if (!isErrorLevel(line.level)) continue;
    const id = kindId(groupKeyOf(line));
    const kind = (kinds ?? log.kinds)[id];
    const at = line.timestamp ?? now;
    // Came after the last one read: always for a live line, for an initial one only when its time says so.
    const later = !initial || (line.timestamp !== null && line.timestamp > log.through);
    const came = (state: "new" | "again"): Kind => ({ state, at, count: 1, text: line.parsed.message.slice(0, 300) });
    if (!kind) {
      const isNew = log.ready && (later || line.timestamp === null);
      set(id, isNew ? came("new") : { state: "known", at });
    } else if (kind.state === "resolved") {
      if (!initial || (line.timestamp !== null && line.timestamp > kind.at)) set(id, came("again"));
    } else if (isUnseen(kind)) {
      if (later) set(id, { ...kind, count: (kind.count ?? 1) + 1 });
    } else if (at - kind.at > HOUR_MS) {
      set(id, { ...kind, at });
    }
    // A time ahead of the clock would hide every later error.
    if (!initial && line.timestamp !== null) through = Math.max(through, Math.min(line.timestamp, now));
  }
  if (!kinds && through === log.through) return log;
  return { ...log, through, kinds: kinds ? trimKinds(kinds) : log.kinds };
}

/** What the log held when it was opened has been read; `last` is the time of its last error. */
export function finishInitial(log: LogAlerts, last: number, now: number): LogAlerts {
  const through = Math.max(log.through, Math.min(last, now));
  return log.ready && through === log.through ? log : { ...log, ready: true, through };
}

function trimKinds(kinds: Record<string, Kind>): Record<string, Kind> {
  const all = Object.entries(kinds);
  if (all.length <= MAX_KINDS) return kinds;
  const keep = (kind: Kind) => (kind.state === "resolved" || kind.state === "muted" ? 2 : isUnseen(kind) ? 1 : 0);
  all.sort(([, a], [, b]) => keep(b) - keep(a) || b.at - a.at);
  // Some room, so that it is not sorted again with every new kind.
  return Object.fromEntries(all.slice(0, MAX_KINDS * 0.9));
}

export function setKind(log: LogAlerts, id: string, state: "known" | "resolved" | "muted", now: number): LogAlerts {
  return { ...log, kinds: { ...log.kinds, [id]: { state, at: now } } };
}

export function seeAll(log: LogAlerts, now: number): LogAlerts {
  return {
    ...log,
    kinds: Object.fromEntries(
      Object.entries(log.kinds).map(([id, kind]) => [id, isUnseen(kind) ? { state: "known", at: now } : kind]),
    ),
  };
}

const untold = (log: LogAlerts) => Object.values(log.kinds).filter((kind) => isUnseen(kind) && !kind.told);

/** How long to wait before telling, or null when there is nothing to tell. */
export function tellIn(log: LogAlerts, now: number): number | null {
  if (!log.ready || untold(log).length === 0) return null;
  return Math.max(SETTLE_MS, Math.min(WINDOW_MS, log.sentAt + WINDOW_MS - now));
}

export const noticeKey = (entryId: string) => `errors:${entryId}`;

/** One notification per log: a later one takes the place of the last. */
export function buildNotice(
  log: LogAlerts,
  entry: { id: string; label: string },
  resourceId: string,
  now: number,
): { notice: AppletNotificationInput; log: LogAlerts } | null {
  const fresh = untold(log);
  if (fresh.length === 0) return null;
  const top = fresh.reduce((a, b) => ((b.count ?? 1) > (a.count ?? 1) ? b : a));
  const count = top.count ?? 1;
  const others = unseenCount(log) - fresh.length;
  const at = Math.max(log.toldAt + 1, ...fresh.map((kind) => Math.min(kind.at, now)));
  const label = entry.label.slice(0, 120);
  return {
    notice: {
      key: noticeKey(entry.id),
      at,
      kind: "read",
      title:
        fresh.length > 1
          ? `${label}: ${fresh.length} new errors`
          : top.state === "again" ? `${label}: an error came back` : `${label}: new error`,
      body: [
        `${top.text ?? ""}${count > 1 ? ` (${count.toLocaleString("en-US")} times)` : ""}`,
        ...(others > 0 ? [`${others} more you have not opened yet`] : []),
      ].join("\n"),
      openUrl: `rightplace://app/resource/${resourceId}?errorsIn=${encodeURIComponent(entry.id)}`,
    },
    log: {
      ...log,
      toldAt: at,
      sentAt: now,
      kinds: Object.fromEntries(
        Object.entries(log.kinds).map(([id, kind]) => [id, isUnseen(kind) ? { ...kind, told: true } : kind]),
      ),
    },
  };
}

/** The log a notification's link names, or null. */
export function linkedLog(tabPath: string | null | undefined): string | null {
  const at = tabPath?.indexOf("?") ?? -1;
  return at < 0 ? null : new URLSearchParams(tabPath!.slice(at + 1)).get("errorsIn");
}
