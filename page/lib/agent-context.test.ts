import { describe, expect, it, vi } from "vitest";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import type { LogEntry } from "../AddLogEntryModal";
import { copyForAgent, groupContext, lineContext } from "./agent-context.js";
import { groupLines } from "./log-groups.js";
import { readLine } from "./log-lines.js";

const entries: LogEntry[] = [
  { id: "a", label: "app.log", source: "local", filePath: "/var/log/app.log" },
  { id: "b", label: "api", source: "api", url: "https://me:pw@api.test/logs?token=abc" },
];
const places = new Map<string, number>();
const make = (n: number, sourceId: string, text = `2026-07-15T10:00:00Z ERROR job ${n} failed`) =>
  readLine({ line: text, timestamp: null, level: null, isJson: false, lineNumber: n, sourceId, sourceLabel: sourceId }, places, null);
const source = { resourceId: "r1", projectId: "p1", entries };

describe("context for an agent", () => {
  it("marks the line, names its log and leaves keys of an endpoint out", () => {
    const lines = [make(1, "a"), make(2, "b"), make(3, "a")];
    const context = lineContext(source, lines[1]!, lines);
    expect(context.title).toBe("job 2 failed");
    expect(context.text).toContain("app.log: the file /var/log/app.log; api: the endpoint https://api.test/logs.");
    expect(context.text).toContain("\n> [b] 2: 2026-07-15T10:00:00Z ERROR job 2 failed\n");
    expect(context.text).not.toMatch(/token|pw@/);
  });

  it("stays within the host's limit with very long lines", () => {
    const lines = Array.from({ length: 100 }, (_, i) => make(i, "a", `2026-07-15T10:00:00Z ERROR ${"가".repeat(5000)}`));
    const context = lineContext(source, lines[50]!, lines);
    expect(new TextEncoder().encode(context.text).length).toBeLessThanOrEqual(15 * 1024);
    expect(context.title.length).toBeLessThanOrEqual(200);
  });

  it("describes a group with its count and changing parts", () => {
    const lines = [make(1, "a"), make(2, "a")];
    const context = groupContext(source, groupLines(lines)[0]!, lines[1]!, lines);
    expect(context.text).toContain("appears 2 times");
    expect(context.title).toBe("job <number> failed");
  });

  it("copies the rpid, or the facts when the host makes none", async () => {
    const write = vi.fn(async () => {});
    const context = lineContext(source, make(1, "a"), []);
    await copyForAgent({ sdk: { contextIds: { create: async () => ({ rpid: "rpid:abc" }) }, clipboard: { write } } } as unknown as AppletCtx, context);
    await copyForAgent({ sdk: { clipboard: { write } } } as unknown as AppletCtx, context);
    expect(write.mock.calls.map((c) => (c as unknown as string[])[0])).toEqual([
      expect.stringContaining("`rprp context rpid:abc`"), expect.stringContaining("/var/log/app.log"),
    ]);
  });
});
