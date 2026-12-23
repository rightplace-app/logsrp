// From the lines Core sends to the list the page shows.
import { parseLogJson, parseLogText, type ParsedLogText } from "./log-format.js";

/** A line as Core's log stream sends it. */
export interface RawLogLine {
  line: string;
  timestamp: number | null;
  level: string | null;
  isJson: boolean;
  /** Its number in its own log; starts again when the file is replaced. */
  lineNumber: number;
  sourceId?: string;
  sourceLabel?: string;
}

export interface LogLine extends RawLogLine {
  /** Unique on this page. */
  id: number;
  parsed: ParsedLogText;
  /** Its place in time: its own, or for a line without one that of the line before it in its log. */
  time: number;
}

let lastId = 0;

/**
 * Reads a line. `places` keeps the last time of each log. A level or time written in the
 * line wins over Core's guess, which takes a time without a zone for UTC.
 */
export function readLine(raw: RawLogLine, places: Map<string, number>, arrived: number | null): LogLine {
  const parsed = (raw.isJson ? parseLogJson(raw.line) : null) ?? parseLogText(raw.line);
  const timestamp = parsed.timestamp ?? raw.timestamp;
  const source = raw.sourceId ?? "";
  // Lines that follow a dated one (a stack trace) stay with it. In a log without times, a line
  // that came while the page was open counts as written then, an older one as before all others.
  const time = timestamp ?? places.get(source) ?? arrived ?? -Infinity;
  if (timestamp !== null) places.set(source, timestamp);
  return { ...raw, id: ++lastId, parsed, timestamp, level: parsed.level ?? raw.level, time };
}

/** Adds lines and keeps the newest `max`. `byTime` puts several logs in one order of time. */
export function addLines(lines: LogLine[], batch: LogLine[], max: number, byTime: boolean): LogLine[] {
  const next = lines.concat(batch);
  if (byTime) {
    let ordered = true;
    for (let i = Math.max(1, lines.length); i < next.length && ordered; i++) ordered = next[i - 1]!.time <= next[i]!.time;
    // The sort is stable: lines of the same time keep the order they came in.
    if (!ordered) next.sort((a, b) => (a.time === b.time ? 0 : a.time < b.time ? -1 : 1));
  }
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Waiting lines that could never be shown are dropped before they are read: the newest `max` of each log stay. */
export function trimWaiting(waiting: RawLogLine[], max: number): RawLogLine[] {
  if (waiting.length <= max) return waiting;
  const counts = new Map<string, number>();
  const kept: RawLogLine[] = [];
  for (let i = waiting.length - 1; i >= 0; i--) {
    const source = waiting[i]!.sourceId ?? "";
    const count = (counts.get(source) ?? 0) + 1;
    counts.set(source, count);
    if (count <= max) kept.push(waiting[i]!);
  }
  return kept.reverse();
}
