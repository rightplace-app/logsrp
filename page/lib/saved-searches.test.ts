import { describe, expect, it } from "vitest";
import { bookmarkKey } from "./bookmarks.js";
import { describeConditions, hasConditions, NO_CONDITIONS, readSearches, sameConditions } from "./saved-searches.js";

describe("saved searches", () => {
  it("compares conditions, whatever the order of the levels", () => {
    const a = { ...NO_CONDITIONS, search: "timeout", levels: ["ERROR" as const, "FATAL" as const] };
    expect(sameConditions(a, { ...a, search: " timeout", levels: ["FATAL", "ERROR"] })).toBe(true);
    expect(hasConditions(a)).toBe(true);
    expect(hasConditions(NO_CONDITIONS)).toBe(false);
  });

  it("offers a name", () => {
    expect(describeConditions({ search: "timeout", levels: ["ERROR", "FATAL"], from: "09:00", to: "18:00", exclude: "bot" }))
      .toBe("timeout, Error, Fatal, 09:00 to 18:00, without bot");
  });

  it("reads what is stored and leaves out what is not a search", () => {
    expect(readSearches(undefined)).toEqual([]);
    expect(readSearches([null, { id: 1 }, { id: "a", name: "A", search: "x", levels: ["ERROR", "nope"] }]))
      .toEqual([{ id: "a", name: "A", search: "x", levels: ["ERROR"], from: "", to: "", exclude: "" }]);
  });
});

describe("bookmarkKey", () => {
  it("tells equal lines of a file apart, and finds a line of an endpoint read again", () => {
    const at = (lineNumber: number) => ({ line: "same", lineNumber, sourceId: "a" });
    expect(bookmarkKey(at(1), "local")).not.toBe(bookmarkKey(at(2), "local"));
    expect(bookmarkKey(at(1), "api")).toBe(bookmarkKey(at(2), "api"));
  });
});
