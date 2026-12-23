// Lines the person marked to come back to. They hold a copy of the line, so they stay on this device
// and still say what was there after the log is replaced.
import type { LogEntry } from "../AddLogEntryModal";
import type { LogLine } from "./log-lines.js";

const MAX_TEXT = 2000;

export interface Bookmark {
  /** Names the line in its log, see `bookmarkKey`. */
  key: string;
  entryId: string;
  message: string;
  line: string;
  timestamp: number | null;
  level: string | null;
}

/** Only a file numbers its lines the same way each time it is opened. */
export function bookmarkKey(line: Pick<LogLine, "line" | "lineNumber" | "sourceId">, source: LogEntry["source"]): string {
  return JSON.stringify([line.sourceId ?? "", source === "local" ? line.lineNumber : 0, line.line.slice(0, MAX_TEXT)]);
}

export function makeBookmark(line: LogLine, source: LogEntry["source"]): Bookmark {
  return {
    key: bookmarkKey(line, source),
    entryId: line.sourceId ?? "",
    message: line.parsed.message.slice(0, 200),
    line: line.line.slice(0, MAX_TEXT),
    timestamp: line.timestamp,
    level: line.level,
  };
}
