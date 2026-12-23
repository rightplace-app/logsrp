import { describe, expect, it } from "vitest";
import { buildLogsFooter, logSourceLocation } from "./logs-footer.js";

describe("buildLogsFooter", () => {
  it("shows the source, connection and line count", () => {
    expect(buildLogsFooter({ label: "app.log", connected: true, shown: 1200, total: 1200 })).toEqual({
      label: "app.log",
      items: [{ text: "Live", tone: "muted" }, { text: "1,200 lines", tone: "muted" }],
    });
  });

  it("marks a lost connection and a filtered count", () => {
    expect(buildLogsFooter({ connected: false, shown: 3, total: 10 })).toEqual({
      items: [{ text: "Disconnected", tone: "attention" }, { text: "3 / 10 lines", tone: "muted" }],
    });
  });
});

describe("logSourceLocation", () => {
  it("names the file by its path", () => {
    expect(logSourceLocation({ label: "a.log", source: "local", filePath: "/var/log/a.log" })).toBe("/var/log/a.log");
  });

  it("keeps the file name of a long path", () => {
    const text = logSourceLocation({ label: "x", source: "local", filePath: `/${"deep/".repeat(30)}php_error.log` });
    expect(text).toHaveLength(80);
    expect(text.endsWith("php_error.log")).toBe(true);
  });

  it("leaves out the parts of an endpoint that can carry a key", () => {
    expect(logSourceLocation({ label: "x", source: "api", url: "https://me:pw@api.test/logs?token=abc" })).toBe("https://api.test/logs");
  });
});
