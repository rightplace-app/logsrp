import { useEffect, useRef } from "react";
import { useAppletCtx } from "../compat/appletCtx.js";
import type { LogEntry } from "../AddLogEntryModal";
import { readLine, trimWaiting, type LogLine, type RawLogLine } from "../lib/log-lines.js";
import { streamSource } from "../lib/log-stream.js";

const EVERY_MS = 250;
const BUDGET_MS = 20;
const MAX_WAITING = 50_000;

/** Reads a log that is not shown, so that its new errors are noticed. Draws nothing. */
export function ErrorWatch({
  entry,
  onLines,
  onInitialDone,
}: {
  entry: LogEntry;
  onLines: (entryId: string, lines: LogLine[], initial: boolean) => void;
  onInitialDone: (entryId: string) => void;
}) {
  const ctx = useAppletCtx();
  const handlers = useRef({ onLines, onInitialDone });
  handlers.current = { onLines, onInitialDone };

  useEffect(() => {
    const logFiles = ctx.sdk.logFiles;
    if (!logFiles) return;
    let ended = false;
    let stop: (() => void) | null = null;
    let waiting: RawLogLine[] = [];
    let allSent = false;
    let initial = true;
    const places = new Map<string, number>();

    const read = () => {
      waiting = trimWaiting(waiting, MAX_WAITING);
      if (waiting.length > 0) {
        const until = performance.now() + BUDGET_MS;
        const lines: LogLine[] = [];
        while (lines.length < waiting.length && (lines.length % 64 !== 0 || performance.now() < until)) {
          lines.push(readLine(waiting[lines.length]!, places, null));
        }
        waiting = waiting.slice(lines.length);
        handlers.current.onLines(entry.id, lines, initial);
      }
      if (initial && allSent && waiting.length === 0) {
        initial = false;
        handlers.current.onInitialDone(entry.id);
      }
    };
    const timer = setInterval(read, EVERY_MS);

    logFiles
      .follow(
        streamSource(entry, true),
        (payload) => {
          for (const line of (Array.isArray(payload) ? payload : [payload]) as RawLogLine[]) {
            waiting.push({ ...line, sourceId: entry.id });
          }
        },
        () => {
          allSent = true;
        },
      )
      .then((end) => {
        if (ended) end();
        else stop = end;
      })
      .catch((err) => console.error("[logs] Failed to watch a log for errors:", err));

    return () => {
      ended = true;
      clearInterval(timer);
      stop?.();
    };
  }, [ctx, entry]);

  return null;
}
