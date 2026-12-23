import { describe, expect, it } from "vitest";
import { createLineGate, streamSource } from "./log-stream.js";

const line = (lineNumber: number, text: string) => ({ line: text, lineNumber, timestamp: null, level: null, isJson: false });

describe("streamSource", () => {
  it("names a stream the host accepts: a file's own to this page, an endpoint's by its entry", () => {
    const file = streamSource({ id: "0b7e-1", label: "a", source: "local", filePath: "/a.log" }, true);
    expect(file.streamId).toMatch(/^0b7e-1_[A-Za-z0-9_-]+$/);
    expect(streamSource({ id: "0b7e-1", label: "a", source: "api", url: "https://x" }, true)).toMatchObject({ streamId: "0b7e-1", apiEntryId: "0b7e-1" });
    expect(streamSource({ id: "0b7e-1", label: "a", source: "local", filePath: "/a.log" }, false)).toEqual({ filePath: "/a.log" });
  });

  it("never opens a file under the name of a stream that may still be ending", () => {
    const entry = { id: "0b7e-1", label: "a", source: "local" as const, filePath: "/a.log" };
    expect(streamSource(entry, true).streamId).not.toBe(streamSource(entry, true).streamId);
  });
});

describe("createLineGate", () => {
  const through = (lines: ReturnType<typeof line>[], gate = createLineGate()) => lines.filter(gate).map((l) => l.line);

  it("lets each line through once when two pages' streams are mixed", () => {
    const [a, b, c, d] = ["a", "b", "c", "d"].map((text, i) => line(i + 1, text)) as ReturnType<typeof line>[];
    expect(through([c!, a!, b!, a!, c!, b!, c!, d!])).toEqual(["a", "b", "c", "d"]);
  });

  it("keeps out a late line of the log that was open before", () => {
    const gate = createLineGate();
    expect(through([line(1, "a"), line(2, "b"), line(3, "c"), line(2, "other"), line(4, "d")], gate)).toEqual(["a", "b", "c", "d"]);
  });

  it("goes on after the file was emptied, also when it starts with the same line", () => {
    const gate = createLineGate();
    expect(through([line(1, "start"), line(2, "b"), line(3, "c")], gate)).toEqual(["start", "b", "c"]);
    expect(through([line(1, "start"), line(2, "x"), line(3, "y"), line(4, "z")], gate)).toEqual(["x", "y", "z"]);
  });
});
