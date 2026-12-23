import { describe, expect, it } from "vitest";
import { parseDate, parseLogJson, parseLogText, formatLogTime } from "./log-format.js";

describe("parseLogText", () => {
  it("splits an Apache 2.4 line into time, module, level, details and message", () => {
    const p = parseLogText(
      "[Wed Jul 15 21:08:05.128818 2026] [fastcgi:error] [pid 70617:tid 6170800128] [client ::1:58795] FastCGI: incomplete headers, referer: http://localhost:8888/gbdemo",
    );
    expect(p.level).toBe("ERROR");
    expect(p.tags).toEqual(["fastcgi"]);
    expect(p.message).toBe("FastCGI: incomplete headers");
    expect(p.details).toEqual([
      ["pid", "70617"],
      ["tid", "6170800128"],
      ["client", "::1:58795"],
      ["referer", "http://localhost:8888/gbdemo"],
    ]);
    expect(formatLogTime(p.timestamp!)).toBe("Jul 15 21:08:05");
  });

  it("maps Apache severities, with or without a module", () => {
    expect(parseLogText("[:alert] boom").level).toBe("FATAL");
    expect(parseLogText("[:alert] boom").tags).toEqual([]);
    expect(parseLogText("[mpm_event:notice] bye").level).toBe("INFO");
    expect(parseLogText("[core:warn] x").level).toBe("WARN");
  });

  it("reads PHP, nginx and ISO prefixes", () => {
    const php = parseLogText("[15-Jul-2026 21:08:05 UTC] PHP Warning:  Undefined index in /a.php on line 3");
    expect([php.level, php.tags, php.message]).toEqual(["WARN", ["PHP"], "Undefined index in /a.php on line 3"]);
    const nginx = parseLogText("2026/07/15 21:08:05 [error] 123#0: *1 open() failed");
    expect([nginx.level, nginx.message]).toEqual(["ERROR", "123#0: *1 open() failed"]);
    const iso = parseLogText("2026-07-15T21:08:05.123Z INFO [auth] signed in");
    expect([iso.level, iso.tags, iso.message]).toEqual(["INFO", ["auth"], "signed in"]);
    expect(iso.timestamp).toBe(Date.UTC(2026, 6, 15, 21, 8, 5));
  });

  it("puts logs written in different zones on one clock", () => {
    const moment = Date.UTC(2026, 6, 15, 21, 8, 5);
    for (const text of [
      "2026-07-15T21:08:05Z", "2026-07-15T23:08:05.5+02:00", "2026-07-15 21:08:05 UTC", "2026-07-15T21:08:05.6NZ", "15/Jul/2026:14:08:05 -0700",
      "15-Jul-2026 21:08:05 UTC", "15-Jul-2026 17:08:05 America/New_York",
    ]) expect(parseDate(text), text).toBe(moment);
    expect(parseDate("2026-07-15 21:08:05")).toBe(new Date(2026, 6, 15, 21, 8, 5).getTime());
  });

  it("reads access logs, syslog, MySQL and PostgreSQL lines", () => {
    const access = parseLogText('10.0.0.1 - bob [15/Jul/2026:21:08:05 +0000] "GET /a HTTP/1.1" 503 81 "-" "UA"');
    expect(access).toMatchObject({ level: "ERROR", timestamp: Date.UTC(2026, 6, 15, 21, 8, 5), details: [["client", "10.0.0.1"], ["user", "bob"]], message: '"GET /a HTTP/1.1" 503 81 "-" "UA"' });
    expect(parseLogText('::1 - - [15/Jul/2026:21:08:05 +0000] "GET / HTTP/1.1" 200 1').level).toBeNull();
    const sys = parseLogText("Jan  2 03:04:05 host kernel[0]: up");
    expect([formatLogTime(sys.timestamp!), sys.message]).toEqual(["Jan 2 03:04:05", "host kernel[0]: up"]);
    expect(parseLogText("<auth.err> 2026-12-22 13:00:06 host failed")).toMatchObject({ level: "ERROR", tags: ["auth"], message: "host failed" });
    expect(parseLogText("2026-07-15T19:35:11.123456Z 0 [Warning] [MY-010068] [Server] CA is self signed"))
      .toMatchObject({ level: "WARN", tags: ["MY-010068", "Server"], message: "CA is self signed" });
    expect(parseLogText("2026-07-15 19:35:11.123 MST [812] ERROR:  relation missing"))
      .toMatchObject({ level: "ERROR", details: [["pid", "812"]], message: "relation missing" });
  });

  it("reads a JSON line, with its time in seconds, milliseconds or text", () => {
    expect(parseLogJson('{"ts":1784149685.5,"level":"warning","msg":"slow"}')).toMatchObject({ timestamp: 1784149685500, level: "WARN", message: "slow" });
    expect(parseLogJson('{"time":1784149685500}')!.timestamp).toBe(1784149685500);
    expect(parseLogJson('{"time":"2026-07-15T21:08:05Z"}')!.timestamp).toBe(Date.UTC(2026, 6, 15, 21, 8, 5));
    expect(parseLogJson("5")).toBeNull();
  });

  it("turns other bracket prefixes into tags and leaves plain text alone", () => {
    expect(parseLogText("[abc:def] hello [keep] this")).toMatchObject({ tags: ["abc:def"], message: "hello [keep] this", level: null });
    expect(parseLogText("    #0 /var/www/a.php(3): run()")).toMatchObject({ tags: [], message: "    #0 /var/www/a.php(3): run()", timestamp: null });
    expect(parseLogText("[only]")).toMatchObject({ tags: [], message: "[only]" });
  });
});
