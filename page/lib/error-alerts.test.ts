import { describe, expect, it } from "vitest";
import { buildNotice, finishInitial, kindId, linkedLog, newLogAlerts, seeAll, setKind, SETTLE_MS, takeLines, tellIn, unseenCount, WINDOW_MS, type LogAlerts } from "./error-alerts.js";
import { groupKeyOf } from "./log-groups.js";
import { readLine, type LogLine } from "./log-lines.js";

const NOW = Date.UTC(2026, 11, 22, 12);
const entry = { id: "a", label: "app.log" };
let number = 0;
const line = (text: string, timestamp: number | null = null, level = "ERROR"): LogLine =>
  readLine({ line: text, timestamp, level, isJson: false, lineNumber: ++number, sourceId: "a" }, new Map(), null);
const idOf = (text: string) => kindId(groupKeyOf(line(text)));
const watching = (...known: string[]): LogAlerts =>
  finishInitial(takeLines(newLogAlerts(), known.map((k) => line(k, NOW - 1000)), true, NOW), NOW - 1000, NOW);

describe("error alerts", () => {
  it("says nothing about what the log held when alerts were turned on", () => {
    const log = watching("Disk full", "Connection lost");
    expect(unseenCount(log)).toBe(0);
    expect(tellIn(log, NOW)).toBeNull();
  });

  it("tells a kind once, however often it repeats, and ignores warnings", () => {
    let log = watching("Disk full");
    log = takeLines(log, Array.from({ length: 5000 }, (_, i) => line(`User ${i} not found`, NOW + i)), false, NOW + 9000);
    log = takeLines(log, [line("Slow query", NOW, "WARN"), line("Disk full", NOW + 5)], false, NOW + 9000);
    expect(unseenCount(log)).toBe(1);
    expect(tellIn(log, NOW)).toBe(SETTLE_MS);
    const told = buildNotice(log, entry, "r1", NOW + 9000)!;
    expect(told.notice.title).toBe("app.log: new error");
    expect(told.notice.body).toContain("(5,000 times)");
    expect(told.notice.openUrl).toBe("rightplace://app/resource/r1?errorsIn=a");
    const later = takeLines(told.log, [line("User 7 not found", NOW + 10_000)], false, NOW + 10_000);
    expect(tellIn(later, NOW + 10_000)).toBeNull();
    expect(buildNotice(later, entry, "r1", NOW + 10_000)).toBeNull();
  });

  it("tells kinds that come together in one, then waits before the next", () => {
    const first = buildNotice(takeLines(watching(), [line("Disk full"), line("Out of memory"), line("Out of memory")], false, NOW), entry, "r1", NOW)!;
    expect(first.notice.title).toBe("app.log: 2 new errors");
    expect(first.notice.body).toBe("Out of memory (2 times)");
    const next = takeLines(first.log, [line("Segmentation fault")], false, NOW + 60_000);
    expect(tellIn(next, NOW + 60_000)).toBe(WINDOW_MS - 60_000);
    const second = buildNotice(next, entry, "r1", NOW + WINDOW_MS)!;
    expect(second.notice.key).toBe(first.notice.key);
    expect(second.notice.at).toBeGreaterThan(first.notice.at);
    expect(second.notice.body).toContain("2 more you have not opened yet");
  });

  it("after the page was closed, tells only what came meanwhile", () => {
    const log = watching("Disk full");
    const again = takeLines(log, [line("Old and rare", NOW - 90_000), line("Disk full", NOW - 1000), line("Out of memory", NOW + 50)], true, NOW + 100);
    expect(Object.values(again.kinds).filter((k) => k.state === "new").map((k) => k.text)).toEqual(["Out of memory"]);
  });

  it("tells a resolved error when it comes back, not when the old lines are read again", () => {
    const resolved = setKind(watching("Disk full"), idOf("Disk full"), "resolved", NOW);
    expect(takeLines(resolved, [line("Disk full", NOW - 1000), line("Disk full")], true, NOW + 10)).toBe(resolved);
    const back = takeLines(resolved, [line("Disk full", NOW + 5)], false, NOW + 10);
    expect(buildNotice(back, entry, "r1", NOW + 10)!.notice.title).toBe("app.log: an error came back");
  });

  it("says nothing about a muted error", () => {
    const muted = setKind(watching(), idOf("Disk full"), "muted", NOW);
    expect(unseenCount(takeLines(muted, [line("Disk full", NOW + 5)], false, NOW + 10))).toBe(0);
  });

  it("is not blinded by a time ahead of the clock", () => {
    const log = takeLines(watching(), [line("Disk full", NOW + 9 * 3_600_000)], false, NOW);
    expect(log.through).toBe(NOW);
  });

  it("keeps a limited number of kinds, the person's own marks first", () => {
    let log = setKind(watching(), idOf("Disk full"), "muted", 1);
    const letters = (i: number) => `kind ${String.fromCharCode(97 + (i % 26), 97 + (Math.floor(i / 26) % 26), 97 + Math.floor(i / 676))}`;
    log = seeAll(takeLines(log, Array.from({ length: 2500 }, (_, i) => line(letters(i), NOW + i)), false, NOW), NOW);
    log = takeLines(log, [line("one more")], false, NOW);
    expect(Object.keys(log.kinds).length).toBeLessThanOrEqual(2000);
    expect(log.kinds[idOf("Disk full")]?.state).toBe("muted");
  });

  it("reads the log a notification names", () => {
    expect(linkedLog("/resource/r1?errorsIn=a%20b&rpOpened=5")).toBe("a b");
    expect(linkedLog(undefined)).toBeNull();
  });
});
