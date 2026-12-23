import type { Level } from "../state/atoms.js";

export const LEVEL_COLORS: Record<Level, string> = {
  DEBUG: "bg-zinc-400",
  INFO:  "bg-blue-400",
  WARN:  "bg-yellow-400",
  ERROR: "bg-red-400",
  FATAL: "bg-red-500",
};

export const LEVEL_LABEL: Record<Level, string> = {
  DEBUG: "Debug",
  INFO:  "Info",
  WARN:  "Warn",
  ERROR: "Error",
  FATAL: "Fatal",
};

// Only levels that need attention are spelled out in a row.
export const LEVEL_CHIP: Partial<Record<Level, string>> = {
  DEBUG: "bg-zinc-500/10",
  WARN:  "bg-yellow-500/15 text-yellow-600",
  ERROR: "bg-red-500/10 text-red-500",
  FATAL: "bg-red-500 text-white",
};

export function isErrorLevel(level: string | null): boolean {
  return level === "ERROR" || level === "FATAL";
}
