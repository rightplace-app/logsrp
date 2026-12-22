import { describe, expect, it } from "vitest";
import { groupLogFiles, isAbsoluteLogPath } from "./log-file-list.js";

const found = [
  { label: "MAMP", icon: "", paths: ["/m/php_error.log", "/m/mysql_error.log"] },
  { label: "System", icon: "", paths: ["/var/log/system.log"] },
];

describe("groupLogFiles", () => {
  it("puts chosen files first and lists a path once", () => {
    expect(groupLogFiles(found, ["/var/log/system.log"], "")).toEqual([
      { label: "Chosen files", paths: ["/var/log/system.log"] },
      { label: "MAMP", paths: ["/m/php_error.log", "/m/mysql_error.log"] },
    ]);
  });

  it("filters by path or group name", () => {
    expect(groupLogFiles(found, [], "PHP")).toEqual([{ label: "MAMP", paths: ["/m/php_error.log"] }]);
    expect(groupLogFiles(found, [], "mamp")[0]?.paths).toHaveLength(2);
  });
});

it("recognises absolute paths on each system", () => {
  for (const path of ["/var/log/a.log", "C:\\logs\\a.log", "\\\\server\\a.log"]) expect(isAbsoluteLogPath(path)).toBe(true);
  for (const text of ["php", "logs/a.log", "/"]) expect(isAbsoluteLogPath(text)).toBe(false);
});
