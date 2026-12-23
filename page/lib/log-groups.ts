// Groups lines that say the same thing. The parts that change from line to line
// (numbers, paths, addresses, ids, quoted text) are set aside, and lines with the
// same remaining text, level and tags form one group.
import { isErrorLevel } from "./log-levels.js";

export interface GroupableLine {
  line: string;
  timestamp: number | null;
  level: string | null;
  parsed?: { message: string; tags: string[] };
  /** Which log it came from, where several are shown together. */
  sourceId?: string;
  sourceLabel?: string;
}

export type ValueKind = "id" | "url" | "email" | "address" | "time" | "text" | "path" | "number";

/** Fixed text, or a value that changes. */
export type MessagePart = string | { kind: ValueKind; value: string };

export interface LogGroup {
  key: string;
  level: string | null;
  tags: string[];
  sourceId?: string;
  sourceLabel?: string;
  /** A value that is the same in every line of the group is given as fixed text. */
  parts: MessagePart[];
  count: number;
  lastTimestamp: number | null;
  timestamps: number[];
}

// Each is tried at one place in the message, chosen by the character found there.
const QUOTED = /"(?:[^"\\]|\\.)*"|'[^'\n]*'/y;
const REQUEST = /"(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+) HTTP\/[\d.]+" \d{3}\b/y;
const URL_TEXT = /(?:https?|ftp|wss?):\/\/[^\s"'<>)\]]+/y;
const EMAIL = /[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+/y;
const ID = /(?:[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}|0x[0-9a-fA-F]+|(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{12,})\b/y;
const TIME = /(?:\d{4}[-/]\d\d[-/]\d\d(?:[T ]\d\d:\d\d(?::\d\d)?(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?)?|\d\d:\d\d:\d\d(?:[.,]\d+)?)\b/y;
const ADDRESS = /\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/y;
const PATH = /(?:\/[\w.@%+~-]+){2,}\/?/y;
const DRIVE_PATH = /[A-Za-z]:\\[^\s"']+/y;
/** Keeps codes and versions such as AH00489 and php7.4 as text. */
const WORD = /[A-Za-z_][\w']*(?:\.\w+)*/y;
const NUMBER = /\d+(?:[.,]\d+)*/y;

function endOf(pattern: RegExp, text: string, at: number): number {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : -1;
}

export function splitMessage(message: string): MessagePart[] {
  const parts: MessagePart[] = [];
  let fixedFrom = 0;
  let i = 0;
  const value = (kind: ValueKind, from: number, to: number) => {
    if (from > fixedFrom) parts.push(message.slice(fixedFrom, from));
    parts.push({ kind, value: message.slice(from, to) });
    fixedFrom = to;
  };
  const take = (kind: ValueKind, pattern: RegExp): boolean => {
    const end = endOf(pattern, message, i);
    if (end < 0) return false;
    value(kind, i, end);
    i = end;
    return true;
  };

  while (i < message.length) {
    const c = message.charCodeAt(i);
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95) {
      const end = endOf(WORD, message, i);
      const after = message[end];
      if (after === ":" && (take("url", URL_TEXT) || take("path", DRIVE_PATH))) continue;
      if ((after === "@" || after === "-" || after === "+" || after === ".") && (take("id", ID) || take("email", EMAIL))) continue;
      if (end - i >= 12 && take("id", ID)) continue;
      i = end;
    } else if (c >= 48 && c <= 57) {
      if (take("id", ID) || take("time", TIME) || take("address", ADDRESS) || take("email", EMAIL)) continue;
      take("number", NUMBER);
    } else if (c === 34 || c === 39) {
      const request = c === 34 ? endOf(REQUEST, message, i) : -1;
      if (request >= 0) {
        // An access log line: what was asked changes, the method and the answer's status do not.
        const target = message.indexOf(" ", i) + 1;
        value("path", target, message.indexOf(" ", target));
        i = request;
      } else if (!take("text", QUOTED)) i += 1;
    } else if (c === 47) {
      if (!take("path", PATH)) i += 1;
    } else i += 1;
  }
  if (fixedFrom < message.length) parts.push(message.slice(fixedFrom));
  return parts;
}

interface Signature {
  key: string;
  parts: MessagePart[];
}

// A line never changes, and the same lines are grouped again whenever new ones arrive.
const signatures = new WeakMap<GroupableLine, Signature>();

function signatureOf(log: GroupableLine): Signature {
  let signature = signatures.get(log);
  if (!signature) {
    const parts = splitMessage(log.parsed?.message ?? log.line);
    const text = parts.map((part) => (typeof part === "string" ? part : `\u0000${part.kind}\u0000`)).join("");
    signature = { key: JSON.stringify([log.level, log.parsed?.tags ?? [], text, log.sourceId]), parts };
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

/** Groups lines as they are added, so a long log can be grouped a piece at a time. */
export function createGrouper(): { add(log: GroupableLine): void; result(): LogGroup[] } {
  const groups = new Map<string, LogGroup & { varies: boolean[] }>();
  return {
    add(log) {
      const { key, parts } = signatureOf(log);
      let group = groups.get(key);
      if (!group) {
        group = {
          key, level: log.level, tags: log.parsed?.tags ?? [], sourceId: log.sourceId, sourceLabel: log.sourceLabel, parts, count: 0,
          lastTimestamp: null, timestamps: [], varies: parts.map(() => false),
        };
        groups.set(key, group);
      }
      group.count += 1;
      if (log.timestamp !== null) {
        group.timestamps.push(log.timestamp);
        group.lastTimestamp = Math.max(group.lastTimestamp ?? log.timestamp, log.timestamp);
      }
      if (parts === group.parts) return;
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i]!;
        const first = group.parts[i];
        if (typeof part !== "string" && typeof first === "object" && part.value !== first.value) group.varies[i] = true;
      }
    },
    /** Errors first, then warnings, then the rest; the most frequent first within each. */
    result: () =>
      [...groups.values()]
        .map(({ varies, ...group }) => ({
          ...group,
          parts: group.parts.map((part, i) => (typeof part === "string" || varies[i] ? part : part.value)),
        }))
        .sort((a, b) => rank(a.level) - rank(b.level) || b.count - a.count || (b.lastTimestamp ?? 0) - (a.lastTimestamp ?? 0)),
  };
}

export function groupLines(lines: GroupableLine[]): LogGroup[] {
  const grouper = createGrouper();
  for (const log of lines) grouper.add(log);
  return grouper.result();
}
