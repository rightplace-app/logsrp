// Groups lines that say the same thing. The parts that change from line to line
// (numbers, paths, addresses, ids, quoted text) are set aside, and lines with the
// same remaining text, level and tags form one group.
import { isErrorLevel } from "./log-levels.js";

export interface GroupableLine {
  line: string;
  timestamp: number | null;
  level: string | null;
  isJson: boolean;
  lineNumber: number;
  parsed?: { message: string; tags: string[] };
}

export type ValueKind = "id" | "url" | "email" | "address" | "time" | "text" | "path" | "number";

/** Fixed text, or a value that changes. */
export type MessagePart = string | { kind: ValueKind; value: string };

export interface LogGroup {
  key: string;
  level: string | null;
  tags: string[];
  /** A value that is the same in every line of the group is given as fixed text. */
  parts: MessagePart[];
  count: number;
  lastTimestamp: number | null;
  timestamps: number[];
}

// Tried in this order at each position. "word" keeps codes such as AH00489 and php7.4 as text.
const VALUES = new RegExp(
  [
    String.raw`"(?<method>GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (?<target>\S+)(?<status> HTTP/[\d.]+" \d{3}\b)`,
    String.raw`(?<text>"(?:[^"\\]|\\.)*"|'[^'\n]*')`,
    String.raw`(?<url>\b(?:https?|ftp|wss?)://[^\s"'<>)\]]+)`,
    String.raw`(?<id>\b[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\b|\b0x[0-9a-fA-F]+\b|\b(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{12,}\b)`,
    String.raw`(?<time>\b\d{4}[-/]\d\d[-/]\d\d(?:[T ]\d\d:\d\d(?::\d\d)?(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?)?|\b\d\d:\d\d:\d\d(?:[.,]\d+)?)`,
    String.raw`(?<address>\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b)`,
    String.raw`(?<email>\b[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+)`,
    String.raw`(?<path>[A-Za-z]:\\[^\s"']+|(?:/[\w.@%+~-]+){2,}/?)`,
    String.raw`(?<word>[A-Za-z_][\w']*(?:\.\w+)*)`,
    String.raw`(?<number>\d+(?:[.,]\d+)*)`,
  ].join("|"),
  "g",
);

const KINDS: ValueKind[] = ["text", "url", "id", "time", "address", "email", "path", "number"];

export function splitMessage(message: string): MessagePart[] {
  const parts: MessagePart[] = [];
  let fixed = "";
  let last = 0;
  const value = (kind: ValueKind, text: string) => {
    if (fixed) parts.push(fixed);
    fixed = "";
    parts.push({ kind, value: text });
  };
  for (const match of message.matchAll(VALUES)) {
    const found = match.groups!;
    fixed += message.slice(last, match.index);
    last = match.index + match[0].length;
    if (found.method) {
      // An access log line: what was asked changes, the method and the answer's status do not.
      fixed += `"${found.method} `;
      value("path", found.target!);
      fixed += found.status!;
      continue;
    }
    const kind = KINDS.find((name) => found[name] !== undefined);
    if (kind) value(kind, match[0]);
    else fixed += match[0];
  }
  fixed += message.slice(last);
  if (fixed) parts.push(fixed);
  return parts;
}

interface Signature {
  key: string;
  parts: MessagePart[];
}

// A line never changes, and the same lines are grouped again whenever new ones arrive.
const signatures = new WeakMap<GroupableLine, Signature>();

function messageOf(log: GroupableLine): string {
  if (log.isJson) {
    try {
      const obj = JSON.parse(log.line);
      return String(obj.message || obj.msg || obj.error || log.line);
    } catch {
      return log.line;
    }
  }
  return log.parsed?.message ?? log.line;
}

function signatureOf(log: GroupableLine): Signature {
  let signature = signatures.get(log);
  if (!signature) {
    const parts = splitMessage(messageOf(log));
    const text = parts.map((part) => (typeof part === "string" ? part : `\u0000${part.kind}\u0000`)).join("");
    signature = { key: JSON.stringify([log.level, log.parsed?.tags ?? [], text]), parts };
    signatures.set(log, signature);
  }
  return signature;
}

export function groupKeyOf(log: GroupableLine): string {
  return signatureOf(log).key;
}

function rank(level: string | null): number {
  return isErrorLevel(level) ? 0 : level === "WARN" ? 1 : 2;
}

/** Errors first, then warnings, then the rest; the most frequent first within each. */
export function groupLines(lines: GroupableLine[]): LogGroup[] {
  const groups = new Map<string, LogGroup & { first: MessagePart[]; varies: boolean[] }>();
  for (const log of lines) {
    const { key, parts } = signatureOf(log);
    let group = groups.get(key);
    if (!group) {
      group = {
        key, level: log.level, tags: log.parsed?.tags ?? [], parts, count: 0, lastTimestamp: null, timestamps: [],
        first: parts, varies: parts.map(() => false),
      };
      groups.set(key, group);
    }
    group.count += 1;
    if (log.timestamp !== null) {
      group.timestamps.push(log.timestamp);
      group.lastTimestamp = Math.max(group.lastTimestamp ?? log.timestamp, log.timestamp);
    }
    if (parts !== group.first) {
      parts.forEach((part, i) => {
        const first = group.first[i];
        if (typeof part !== "string" && typeof first === "object" && part.value !== first.value) group.varies[i] = true;
      });
    }
  }
  return [...groups.values()]
    .map(({ first, varies, ...group }) => ({
      ...group,
      parts: first.map((part, i) => (typeof part === "string" || varies[i] ? part : part.value)),
    }))
    .sort((a, b) => rank(a.level) - rank(b.level) || b.count - a.count || (b.lastTimestamp ?? 0) - (a.lastTimestamp ?? 0));
}
