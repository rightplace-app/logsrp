// What the page puts in the host's global footer.
import type { FooterItem } from "@rightplace/applet-sdk/v2";

import type { LogEntry } from "../AddLogEntryModal";

const MAX_LABEL = 80; // The host cuts a longer label at its end, which would drop the file name.

/** Where the open log is read from: the file's path, or the endpoint without
 *  its query and sign-in part, which can carry a key. */
export function logSourceLocation(entry: Pick<LogEntry, "label" | "source" | "filePath" | "url">): string {
  let text = entry.label;
  if (entry.source === "local" && entry.filePath) text = entry.filePath;
  if (entry.source === "api" && entry.url) {
    try {
      const url = new URL(entry.url);
      text = `${url.origin}${url.pathname}`;
    } catch {
      text = entry.url.split(/[?#]/)[0]!;
    }
  }
  if (text.length <= MAX_LABEL) return text;
  const head = 24;
  return `${text.slice(0, head)}…${text.slice(-(MAX_LABEL - head - 1))}`;
}

export interface LogsFooterInput {
  label?: string;
  connected: boolean;
  shown: number;
  total: number;
}

export function buildLogsFooter({ label, connected, shown, total }: LogsFooterInput): { label?: string; items: FooterItem[] } {
  const count = shown === total ? total.toLocaleString("en-US") : `${shown.toLocaleString("en-US")} / ${total.toLocaleString("en-US")}`;
  return {
    ...(label ? { label } : {}),
    items: [
      { text: connected ? "Live" : "Disconnected", tone: connected ? "muted" : "attention" },
      { text: `${count} lines`, tone: "muted" },
    ],
  };
}
