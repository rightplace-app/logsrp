import { describe, expect, it } from "vitest";
import { parseLogText, formatLogTime } from "./log-format.js";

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
    expect(formatLogTime(iso.timestamp!)).toBe("Jul 15 21:08:05");
  });

  it("turns other bracket prefixes into tags and leaves plain text alone", () => {
    expect(parseLogText("[abc:def] hello [keep] this")).toMatchObject({ tags: ["abc:def"], message: "hello [keep] this", level: null });
    expect(parseLogText("    #0 /var/www/a.php(3): run()")).toMatchObject({ tags: [], message: "    #0 /var/www/a.php(3): run()", timestamp: null });
    expect(parseLogText("[only]")).toMatchObject({ tags: [], message: "[only]" });
  });
});
