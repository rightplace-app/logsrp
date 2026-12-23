// Splits one raw log line into the parts a row draws: time, level, source tags,
// message and the noisy details (pid, client, referer). The raw line stays the
// thing that is searched and copied.

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR" | "FATAL";

export interface ParsedLogText {
  timestamp: number | null;
  level: LogLevel | null;
  tags: string[];
  message: string;
  details: [string, string][];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const SEVERITY: Record<string, LogLevel> = {
  emerg: "FATAL", emergency: "FATAL", alert: "FATAL", crit: "FATAL", critical: "FATAL", fatal: "FATAL", panic: "FATAL",
  error: "ERROR", err: "ERROR",
  warn: "WARN", warning: "WARN",
  notice: "INFO", info: "INFO", note: "INFO", system: "INFO", log: "INFO",
  debug: "DEBUG", trace: "DEBUG",
};

function severity(word: string): LogLevel | null {
  return SEVERITY[word.toLowerCase().replace(/^trace\d$/, "trace")] ?? null;
}

const HOUR = 3_600_000;
const zoneOffsets = new Map<string, number>();

/** How far a named zone ("America/New_York") is from UTC at that hour; null when the name is not one. */
function namedZoneOffset(zone: string, utc: number): number | null {
  const hour = Math.floor(utc / HOUR);
  const key = `${zone}|${hour}`;
  let offset = zoneOffsets.get(key);
  if (offset === undefined) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
      }).formatToParts(hour * HOUR);
      const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
      offset = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute")) - hour * HOUR;
    } catch {
      return null;
    }
    zoneOffsets.set(key, offset);
  }
  return offset;
}

/** The moment a log wrote down. With a zone it is that moment; without one the log's
 *  computer is taken to be this one, so the time is local. */
function at(year: string, month: number, day: string, h: string, m: string, s: string, zone?: string): number | null {
  if (month < 0) return null;
  if (zone) {
    const utc = Date.UTC(+year, month, +day, +h, +m, +s);
    if (/^(?:Z|UTC|GMT)$/i.test(zone)) return utc;
    const offset = zone.match(/^([+-])(\d\d):?(\d\d)$/);
    if (offset) return utc - (offset[1] === "-" ? -1 : 1) * (+offset[2]! * 60 + +offset[3]!) * 60_000;
    if (zone.includes("/")) {
      const named = namedZoneOffset(zone, utc);
      if (named !== null) return utc - named;
    }
  }
  return new Date(+year, month, +day, +h, +m, +s).getTime();
}

// ".6N" is what mysqld_safe writes for the fraction on macOS.
const ISO = /^(\d{4})[-/](\d\d)[-/](\d\d)[T ](\d\d):(\d\d):(\d\d)(?:[.,]\d+N?)?(?: ?(Z|UTC|GMT|[+-]\d\d:?\d\d))?$/;

export function parseDate(text: string): number | null {
  // The shortest accepted form is 19 characters.
  if (text.length < 19) return null;
  let m = text.match(ISO);
  if (m) return at(m[1]!, +m[2]! - 1, m[3]!, m[4]!, m[5]!, m[6]!, m[7]);
  m = text.match(/^(?:\w{3} )?(\w{3}) +(\d{1,2}) (\d\d):(\d\d):(\d\d)(?:\.\d+)? (\d{4})$/);
  if (m) return at(m[6]!, MONTHS.indexOf(m[1]!), m[2]!, m[3]!, m[4]!, m[5]!);
  m = text.match(/^(\d\d)[-/](\w{3})[-/](\d{4})[ :](\d\d):(\d\d):(\d\d)(?: (\S+))?$/);
  if (m) return at(m[3]!, MONTHS.indexOf(m[2]!), m[1]!, m[4]!, m[5]!, m[6]!, m[7]);
  return null;
}

/** "Dec 22 10:11:12" has no year: the latest one that is not in the future. */
function parseSyslogDate(text: string, now = Date.now()): number | null {
  const m = text.match(/^(\w{3}) +(\d{1,2}) (\d\d):(\d\d):(\d\d)$/);
  if (!m) return null;
  const year = new Date(now).getFullYear();
  const time = at(String(year), MONTHS.indexOf(m[1]!), m[2]!, m[3]!, m[4]!, m[5]!);
  return time !== null && time > now + 24 * HOUR
    ? at(String(year - 1), MONTHS.indexOf(m[1]!), m[2]!, m[3]!, m[4]!, m[5]!)
    : time;
}

export function formatLogTime(timestamp: number): string {
  const d = new Date(timestamp);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${MONTHS[d.getMonth()]} ${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** A JSON line's message, level and time. Core's own reading of the time takes seconds for milliseconds. */
export function parseLogJson(line: string): ParsedLogText | null {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof obj !== "object" || obj === null) return null;
  const time = obj.timestamp ?? obj.ts ?? obj.time;
  let timestamp: number | null = null;
  if (typeof time === "number") timestamp = Math.floor(time < 1e11 ? time * 1000 : time);
  else if (typeof time === "string") timestamp = parseDate(time);
  const level = obj.level ?? obj.severity;
  return {
    timestamp,
    level: typeof level === "string" ? severity(level) : null,
    tags: [],
    message: String(obj.message || obj.msg || obj.error || line),
    details: [],
  };
}

const ACCESS = /^(\S+) \S+ (\S+) \[([^\]]{19,40})\] (?="[^"]*" (\d{3})\b)/;

export function parseLogText(raw: string): ParsedLogText {
  const out: ParsedLogText = { timestamp: null, level: null, tags: [], message: raw, details: [] };
  let rest = raw;
  const first = raw.charCodeAt(0);

  // An access log: address, user, time, request, status.
  const access = first !== 91 /* [ */ && raw.includes('] "') ? raw.match(ACCESS) : null;
  if (access) {
    const status = +access[4]!;
    out.timestamp = parseDate(access[3]!);
    out.level = status >= 500 ? "ERROR" : status >= 400 ? "WARN" : null;
    out.details.push(["client", access[1]!]);
    if (access[2] !== "-") out.details.push(["user", access[2]!]);
    out.message = raw.slice(access[0].length);
    return out;
  }

  // Syslog priority written as words: "<auth.err> ".
  if (first === 60 /* < */) {
    const priority = rest.match(/^<(\w+)\.(\w+)>\s*/);
    if (priority && severity(priority[2]!)) {
      out.level = severity(priority[2]!);
      out.tags.push(priority[1]!);
      rest = rest.slice(priority[0].length);
    }
  }

  const c = rest.charCodeAt(0);
  if (c >= 48 && c <= 57) {
    const bare = rest.match(/^(\d{4}[-/]\d\d[-/]\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+N?)?(?:Z|[+-]\d\d:?\d\d| (?:UTC|GMT)(?= ))?)(?: [A-Z]{2,4}T(?= \[))?\s+/);
    if (bare) {
      out.timestamp = parseDate(bare[1]!);
      rest = rest.slice(bare[0].length);
      // MySQL writes the thread before the level: "0 [Warning]".
      const thread = rest.match(/^(\d+) (?=\[)/);
      if (thread) {
        out.details.push(["thread", thread[1]!]);
        rest = rest.slice(thread[0].length);
      }
    }
  } else if (c >= 65 && c <= 90) {
    const syslog = rest.match(/^([A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d) /);
    if (syslog) {
      out.timestamp = parseSyslogDate(syslog[1]!);
      rest = rest.slice(syslog[0].length);
    }
  }

  for (;;) {
    const next = rest.charCodeAt(0);
    // A level word standing on its own: "INFO message", "ERROR: message".
    if (next >= 65 && next <= 90 && out.level === null) {
      const word = rest.match(/^(?:(DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|FATAL|CRITICAL|TRACE|PANIC)\b:?|(LOG):)\s+/);
      if (!word) break;
      out.level = severity((word[1] ?? word[2])!);
      rest = rest.slice(word[0].length);
      continue;
    }
    if (next !== 91 /* [ */) break;
    const end = rest.indexOf("]");
    const body = rest.slice(1, end);
    if (end < 2 || end > 61 || body.includes("[")) break;
    const date = out.timestamp === null ? parseDate(body) : null;
    const moduleLevel = date === null ? body.match(/^([\w.-]*):(emerg|alert|crit|error|warn|notice|info|debug|trace\d?)$/i) : null;
    const process = moduleLevel ? null : body.match(/^(?:pid )?(\d+)(?::tid (\d+))?$/);
    if (date !== null) {
      out.timestamp = date;
    } else if (moduleLevel) {
      out.level = severity(moduleLevel[2]!);
      if (moduleLevel[1]) out.tags.push(moduleLevel[1]);
    } else if (process) {
      out.details.push(["pid", process[1]!]);
      if (process[2]) out.details.push(["tid", process[2]]);
    } else if (body.startsWith("client ") || body.startsWith("remote ")) {
      out.details.push([body.slice(0, 6), body.slice(7)]);
    } else if (severity(body)) {
      out.level = severity(body);
    } else {
      out.tags.push(body);
    }
    rest = rest.slice(end + 1).trimStart();
  }

  const php = rest.startsWith("PHP ")
    ? rest.match(/^PHP (Fatal error|Parse error|Recoverable error|error|Warning|Notice|Deprecated|Strict Standards):\s+/i)
    : null;
  if (php) {
    const kind = php[1]!.toLowerCase();
    out.level = kind === "fatal error" ? "FATAL" : kind.endsWith("error") ? "ERROR" : kind === "warning" ? "WARN" : "INFO";
    out.tags.push("PHP");
    rest = rest.slice(php[0].length);
  }

  const referer = rest.lastIndexOf(", referer: ");
  if (referer >= 0 && !/\s/.test(rest.slice(referer + 11)) && rest.length > referer + 11) {
    out.details.push(["referer", rest.slice(referer + 11)]);
    rest = rest.slice(0, referer);
  }

  // A line that is only a prefix is shown as it is.
  if (!rest.trim()) return { ...out, tags: [], details: [], message: raw };
  out.message = rest;
  return out;
}
