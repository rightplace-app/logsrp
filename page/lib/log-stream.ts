import type { LogEntry } from "../AddLogEntryModal";
import type { RawLogLine } from "./log-lines.js";

const PAGE_ID = Math.random().toString(36).slice(2, 10);
let opened = 0;

/**
 * What Core's log stream needs to open this log. Where Core runs several streams, a file gets a new one
 * each time it is opened: pages that share a stream each get what the other one asked for, and a stream
 * opened again under the name of one that is still ending could not be stopped any more, so that its
 * lines came twice. An endpoint's stream carries the entry's id, which names its saved secret.
 */
export function streamSource(entry: LogEntry, streams: boolean) {
  return entry.source === "local"
    ? { filePath: entry.filePath, ...(streams ? { streamId: `${entry.id}_${PAGE_ID}_${++opened}` } : {}) }
    : {
        apiUrl: entry.url,
        apiAuthType: entry.authType || "none",
        apiHeaderName: entry.headerName,
        apiPollIntervalSec: entry.pollIntervalSec,
        apiEntryId: entry.id,
        ...(streams ? { streamId: entry.id } : {}),
      };
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h;
}

/**
 * A host with one stream for the Resource sends every page what any of them asked for: another page that
 * opens the same file makes its lines come again here, mixed with those of the stream it replaces.
 * Lets each line of the file through once, in order. A file that was emptied also starts at line 1 again,
 * but with other lines: those are let through.
 */
export function createLineGate(): (line: RawLogLine) => boolean {
  const seen: number[] = [];
  let previous = 0;
  return (line) => {
    const at = line.lineNumber - 1;
    const follows = at === previous;
    previous = line.lineNumber;
    // The middle of a stream another page asked for; this page's own starts at line 1.
    if (at > seen.length) return false;
    const text = hash(line.line);
    if (at < seen.length) {
      // Alone it is a late line of the log that was open before, not the file starting over.
      if (seen[at] === text || (at > 0 && !follows)) return false;
      seen.length = at;
    }
    seen.push(text);
    return true;
  };
}
