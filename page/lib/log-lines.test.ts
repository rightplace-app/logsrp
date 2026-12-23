import { describe, expect, it } from "vitest";
import { addLines, readLine, trimWaiting, type RawLogLine } from "./log-lines.js";

const raw = (line: string, sourceId?: string): RawLogLine => ({ line, timestamp: null, level: null, isJson: line.startsWith("{"), lineNumber: 1, sourceId });

describe("reading and ordering lines", () => {
  it("puts logs in one order of time and keeps a stack trace with its line", () => {
    const places = new Map<string, number>();
    const read = (line: string, source: string) => readLine(raw(line, source), places, null);
    const a = [read("2026-07-15T10:00:02Z ERROR boom", "a"), read("  at main()", "a"), read("2026-07-15T10:00:04Z INFO ok", "a")];
    const b = [read("no time yet", "b"), read("2026-07-15T12:00:01+02:00 first", "b"), read("2026-07-15T12:00:03+02:00 third", "b")];
    const lines = addLines(addLines([], a, 10, true), b, 10, true);
    expect(lines.map((l) => l.parsed.message)).toEqual(["no time yet", "first", "boom", "  at main()", "third", "ok"]);
    expect(addLines(lines, [], 2, true).map((l) => l.parsed.message)).toEqual(["third", "ok"]);
    expect(new Set(lines.map((l) => l.id)).size).toBe(6);
  });

  it("dates a line of a log without times by its arrival", () => {
    expect(readLine(raw("hello"), new Map(), 500)).toMatchObject({ time: 500, timestamp: null });
  });

  it("keeps the order lines came in when it shows one log", () => {
    const places = new Map<string, number>();
    const lines = ["2026-07-15T10:00:02Z b", "2026-07-15T10:00:01Z a"].map((l) => readLine(raw(l), places, null));
    expect(addLines([], lines, 10, false).map((l) => l.parsed.message)).toEqual(["b", "a"]);
  });

  it("drops waiting lines per log, oldest first", () => {
    const waiting = [raw("1", "a"), raw("x", "b"), raw("2", "a"), raw("3", "a")];
    expect(trimWaiting(waiting, 2).map((l) => l.line)).toEqual(["x", "2", "3"]);
    expect(trimWaiting(waiting, 4)).toBe(waiting);
  });
});
