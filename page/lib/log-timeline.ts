// Counts lines per slice of time for the graph above the log.
import { isErrorLevel } from "./log-levels.js";

export interface TimeRange {
  from: number;
  /** Not included. */
  to: number;
}

export interface TimeSlice extends TimeRange {
  errors: number;
  warnings: number;
  other: number;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const STEPS = [
  SECOND, 2 * SECOND, 5 * SECOND, 10 * SECOND, 15 * SECOND, 30 * SECOND,
  MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE,
  HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 30 * DAY,
];

/** Null when the lines carry no time, or all the same one: there is nothing to draw. */
export function buildTimeline(
  lines: { timestamp: number | null; level: string | null }[],
  maxSlices = 60,
): TimeSlice[] | null {
  let min = Infinity;
  let max = -Infinity;
  for (const { timestamp } of lines) {
    if (timestamp === null) continue;
    if (timestamp < min) min = timestamp;
    if (timestamp > max) max = timestamp;
  }
  if (!(max > min)) return null;

  // One slice is kept back because the first one starts before the first line.
  const wanted = (max - min) / (maxSlices - 1);
  const step = STEPS.find((s) => s >= wanted) ?? Math.ceil(wanted / DAY) * DAY;
  // Slices start on round local times.
  const zone = new Date(min).getTimezoneOffset() * MINUTE;
  const start = Math.floor((min - zone) / step) * step + zone;

  const slices: TimeSlice[] = [];
  for (let from = start; from <= max; from += step) {
    slices.push({ from, to: from + step, errors: 0, warnings: 0, other: 0 });
  }
  for (const { timestamp, level } of lines) {
    if (timestamp === null) continue;
    const slice = slices[Math.floor((timestamp - start) / step)]!;
    if (isErrorLevel(level)) slice.errors += 1;
    else if (level === "WARN") slice.warnings += 1;
    else slice.other += 1;
  }
  return slices;
}

/** Counts of the given times in `size` equal parts of the range. */
export function countInParts(timestamps: number[], range: TimeRange, size: number): number[] {
  const counts = new Array<number>(size).fill(0);
  const span = range.to - range.from;
  for (const time of timestamps) {
    const i = Math.floor(((time - range.from) / span) * size);
    if (i >= 0 && i < size) counts[i]! += 1;
  }
  return counts;
}

/** The next index that matches, going round at the ends; -1 when none does. */
export function findFrom(length: number, start: number, step: 1 | -1, matches: (index: number) => boolean): number {
  for (let n = 1; n <= length; n++) {
    const index = (((start + step * n) % length) + length) % length;
    if (matches(index)) return index;
  }
  return -1;
}
