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
  emerg: "FATAL", alert: "FATAL", crit: "FATAL", critical: "FATAL", fatal: "FATAL",
  error: "ERROR", err: "ERROR",
  warn: "WARN", warning: "WARN",
  notice: "INFO", info: "INFO",
  debug: "DEBUG", trace: "DEBUG",
};

function severity(word: string): LogLevel | null {
  return SEVERITY[word.toLowerCase().replace(/^trace\d$/, "trace")] ?? null;
}

/** Wall-clock time as the log wrote it: no zone conversion. */
function at(year: string, month: number, day: string, h: string, m: string, s: string): number | null {
  if (month < 0) return null;
  return new Date(+year, month, +day, +h, +m, +s).getTime();
}

function parseDate(text: string): number | null {
  let m = text.match(/^(?:\w{3} )?(\w{3}) +(\d{1,2}) (\d\d):(\d\d):(\d\d)(?:\.\d+)? (\d{4})$/);
  if (m) return at(m[6]!, MONTHS.indexOf(m[1]!), m[2]!, m[3]!, m[4]!, m[5]!);
  m = text.match(/^(\d\d)-(\w{3})-(\d{4}) (\d\d):(\d\d):(\d\d)(?: \S+)?$/);
  if (m) return at(m[3]!, MONTHS.indexOf(m[2]!), m[1]!, m[4]!, m[5]!, m[6]!);
  m = text.match(/^(\d{4})[-/](\d\d)[-/](\d\d)[T ](\d\d):(\d\d):(\d\d)(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?$/);
  if (m) return at(m[1]!, +m[2]! - 1, m[3]!, m[4]!, m[5]!, m[6]!);
  return null;
}

export function formatLogTime(timestamp: number): string {
  const d = new Date(timestamp);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${MONTHS[d.getMonth()]} ${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

export function parseLogText(raw: string): ParsedLogText {
  const out: ParsedLogText = { timestamp: null, level: null, tags: [], message: raw, details: [] };
  let rest = raw;

  const bare = rest.match(/^(\d{4}[-/]\d\d[-/]\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?)\s+/);
  if (bare) {
    out.timestamp = parseDate(bare[1]!);
    rest = rest.slice(bare[0].length);
  }

  for (;;) {
    // A level word standing on its own: "INFO message", "ERROR: message".
    const word = rest.match(/^(DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|FATAL|CRITICAL|TRACE)\b:?\s+/);
    if (word && out.level === null) {
      out.level = severity(word[1]!);
      rest = rest.slice(word[0].length);
      continue;
    }
    const bracket = rest.match(/^\[([^\[\]]{1,60})\]\s*/);
    if (!bracket) break;
    const body = bracket[1]!;
    const date = out.timestamp === null ? parseDate(body) : null;
    const moduleLevel = body.match(/^([\w.-]*):(emerg|alert|crit|error|warn|notice|info|debug|trace\d?)$/i);
    const process = body.match(/^pid (\d+)(?::tid (\d+))?$/);
    const client = body.match(/^(client|remote) (.+)$/);
    if (date !== null) {
      out.timestamp = date;
    } else if (moduleLevel) {
      out.level = severity(moduleLevel[2]!);
      if (moduleLevel[1]) out.tags.push(moduleLevel[1]);
    } else if (process) {
      out.details.push(["pid", process[1]!]);
      if (process[2]) out.details.push(["tid", process[2]]);
    } else if (client) {
      out.details.push([client[1]!, client[2]!]);
    } else if (severity(body)) {
      out.level = severity(body);
    } else {
      out.tags.push(body);
    }
    rest = rest.slice(bracket[0].length);
  }

  const php = rest.match(/^PHP (Fatal error|Parse error|Recoverable error|error|Warning|Notice|Deprecated|Strict Standards):\s+/i);
  if (php) {
    const kind = php[1]!.toLowerCase();
    out.level = kind === "fatal error" ? "FATAL" : kind.endsWith("error") ? "ERROR" : kind === "warning" ? "WARN" : "INFO";
    out.tags.push("PHP");
    rest = rest.slice(php[0].length);
  }

  const referer = rest.match(/, referer: (\S+)$/);
  if (referer) {
    out.details.push(["referer", referer[1]!]);
    rest = rest.slice(0, referer.index);
  }

  // A line that is only a prefix is shown as it is.
  if (!rest.trim()) return { ...out, tags: [], details: [], message: raw };
  out.message = rest;
  return out;
}
