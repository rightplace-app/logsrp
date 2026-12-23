import { describe, expect, it } from "vitest";
import { buildTimeline, countInParts, findFrom } from "./log-timeline.js";

const at = (h: number, m: number, s = 0) => new Date(2026, 6, 15, h, m, s).getTime();

describe("buildTimeline", () => {
  it("covers every timed line within the slice limit, on round times", () => {
    const lines = [
      { timestamp: at(19, 35, 11), level: "INFO" }, { timestamp: at(20, 0), level: "ERROR" },
      { timestamp: at(21, 8, 52), level: "FATAL" }, { timestamp: at(20, 1), level: "WARN" }, { timestamp: null, level: "ERROR" },
    ];
    const slices = buildTimeline(lines)!;
    expect(slices.length).toBeLessThanOrEqual(60);
    expect(slices[0]!.from).toBe(at(19, 34));
    expect(slices.reduce((sum, s) => sum + s.errors, 0)).toBe(2);
    expect(slices.reduce((sum, s) => sum + s.warnings + s.other, 0)).toBe(2);
  });

  it("never exceeds the limit at a step boundary or over years", () => {
    for (const span of [59_000, 60_000, 59 * 60_000, 86_400_000 * 4000]) {
      const slices = buildTimeline([{ timestamp: at(1, 0, 1), level: null }, { timestamp: at(1, 0, 1) + span, level: null }])!;
      expect(slices.length).toBeLessThanOrEqual(61);
    }
  });

  it("draws nothing without two different times", () => {
    expect(buildTimeline([])).toBeNull();
    expect(buildTimeline([{ timestamp: 5, level: null }, { timestamp: 5, level: null }])).toBeNull();
  });
});

it("counts times per part of a range", () => {
  expect(countInParts([0, 1, 9, 10, -1], { from: 0, to: 10 }, 2)).toEqual([2, 1]);
});

it("finds the next and previous match, going round", () => {
  const errors = (i: number) => i === 1 || i === 3;
  expect(findFrom(5, 1, 1, errors)).toBe(3);
  expect(findFrom(5, 3, 1, errors)).toBe(1);
  expect(findFrom(5, 1, -1, errors)).toBe(3);
  expect(findFrom(5, -1, 1, errors)).toBe(1);
  expect(findFrom(5, 0, 1, () => false)).toBe(-1);
});
