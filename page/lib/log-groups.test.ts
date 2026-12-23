import { describe, expect, it } from "vitest";
import { groupKeyOf, groupLines, splitMessage, type GroupableLine } from "./log-groups.js";

let n = 0;
const line = (text: string, level: string | null = null, timestamp: number | null = null): GroupableLine =>
  ({ line: text, level, timestamp, isJson: false, lineNumber: ++n });
const shape = (text: string) => splitMessage(text).map((p) => (typeof p === "string" ? p : `<${p.kind}>`)).join("");

describe("splitMessage", () => {
  it("sets changing values aside and keeps codes and versions", () => {
    expect(shape(`AH00524: php7.4.33 took 30ms at /var/www/a.php for "bob" from 10.0.0.1:80`))
      .toBe("AH00524: php7.4.33 took <number>ms at <path> for <text> from <address>");
    expect(shape("job 3f2b8c1e-1111-4222-8333-944455556666 can't reach https://a.test/x?y=1"))
      .toBe("job <id> can't reach <url>");
    expect(shape("C:\\logs\\a.log 2026-12-22 10:11:12 me@a.test")).toBe("<path> <time> <email>");
  });

  it("keeps method and status of an access log line", () => {
    expect(shape(`1.2.3.4 - - [x] "GET /api/users HTTP/1.1" 404 81`))
      .toBe(`<address> - - [x] "GET <path> HTTP/1.1" 404 <number>`);
  });

  it("loses no text", () => {
    const text = `a "b" /c/d 1,234.5 'e' x`;
    expect(splitMessage(text).map((p) => (typeof p === "string" ? p : p.value)).join("")).toBe(text);
  });
});

describe("groupLines", () => {
  it("counts, keeps values that never change as text, and puts errors first", () => {
    const groups = groupLines([
      line("started 1", "INFO"), line("started 2", "INFO"), line("started 3", "INFO"),
      line("pid 7 timeout (30 sec)", "ERROR", 10), line("pid 8 timeout (30 sec)", "ERROR", 30),
    ]);
    expect(groups.map((g) => [g.level, g.count, g.lastTimestamp])).toEqual([["ERROR", 2, 30], ["INFO", 3, null]]);
    expect(groups[0]!.parts).toEqual(["pid ", { kind: "number", value: "7" }, " timeout (", "30", " sec)"]);
  });

  it("separates levels and reads the message of a JSON line", () => {
    expect(groupKeyOf(line("a 1", "ERROR"))).not.toBe(groupKeyOf(line("a 1", "INFO")));
    const json = { ...line(`{"msg":"a 1","t":5}`, "INFO"), isJson: true };
    expect(groupKeyOf(json)).toBe(groupKeyOf(line("a 2", "INFO")));
  });
});
