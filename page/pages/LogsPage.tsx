import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useAtom } from "jotai";
import {
  sidebarWidthAtom,
  sidebarCollapsedAtom,
  searchAtom,
  enabledLevelsAtom,
  showAdvancedFilterAtom,
  timestampFromAtom,
  timestampToAtom,
  excludePatternAtom,
  tailingAtom,
  activeEntryIdAtom,
} from "../state/atoms.js";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTabParams } from "../compat/useTabParams.js";
import { useAppletCtx } from "../compat/appletCtx.js";
import {
  Input,
  Button,
  useResize,
  ResizeHandle,
  ContextMenu,
  type ContextMenuState,
  type ContextMenuItem,
} from "@rightplace/ui";
import {
  Search,
  ChevronRight,
  ChevronDown,
  Circle,
  ScrollText,
  Plus,
  X,
  PanelLeftClose,
  PanelLeft,
  Globe,
  Unplug,
  SlidersHorizontal,
  Copy,
  ClipboardCopy,
  ArrowDownToLine,
} from "lucide-react";
import { invokeWordPressApi } from "../lib/wpApi.js";
import AddLogEntryModal, { type LogEntry } from "../AddLogEntryModal";

// ── Types ──────────────────────────────────────────────────────────────

interface LogLine {
  line: string;
  timestamp: number | null;
  level: string | null;
  isJson: boolean;
  lineNumber: number;
}

type Level = "DEBUG" | "INFO" | "WARN" | "ERROR" | "FATAL";

const ALL_LEVELS: Level[] = ["DEBUG", "INFO", "WARN", "ERROR", "FATAL"];

const LEVEL_COLORS: Record<Level, string> = {
  DEBUG: "bg-zinc-400",
  INFO:  "bg-blue-400",
  WARN:  "bg-yellow-400",
  ERROR: "bg-red-400",
  FATAL: "bg-red-500",
};

const LEVEL_BORDER: Record<Level, string> = {
  DEBUG: "border-zinc-400",
  INFO:  "border-blue-400",
  WARN:  "border-yellow-400",
  ERROR: "border-red-400",
  FATAL: "border-red-500",
};

const MAX_LINES = 50_000;
const FLUSH_INTERVAL_MS = 100;
const NEW_LINE_WINDOW_MS = 2000;

// ── PHP log line parser ─────────────────────────────────────────────────

function parsePhpLogLine(raw: string, lineNumber: number): LogLine {
  const match = raw.match(/^\[(\d{2}-\w{3}-\d{4}\s+\d{2}:\d{2}:\d{2})\s+\w+\]/);
  let timestamp: number | null = null;
  if (match) {
    const d = new Date(match[1].replace(/-/g, " "));
    if (!isNaN(d.getTime())) timestamp = d.getTime();
  }

  let level: string | null = null;
  if (/PHP Fatal error|\bfatal\b/i.test(raw)) level = "FATAL";
  else if (/PHP (Parse |Recoverable )?error|\berror\b|\bexception\b/i.test(raw)) level = "ERROR";
  else if (/PHP Warning|\bwarning\b|\bwarn\b/i.test(raw)) level = "WARN";
  else if (/PHP Notice|PHP Deprecated|\bnotice\b|\bdeprecated\b/i.test(raw)) level = "INFO";
  else if (/PHP Strict|\bdebug\b|\btrace\b/i.test(raw)) level = "DEBUG";
  if (!level) level = "INFO";

  let isJson = false;
  try { JSON.parse(raw); isJson = true; } catch { /* not JSON */ }

  return { line: raw, timestamp, level, isJson, lineNumber };
}

// All persistent UI state lives in `state/atoms.ts` and is wired in by
// `App.tsx` via `defineAppletState`. Plain jotai hooks resolve to the
// scoped store via the applet's <Provider>.

// ── Syntax highlighting ────────────────────────────────────────────────

function highlightLine(text: string): React.ReactNode[] {
  const regex =
    /("(?:[^"\\]|\\.)*")|(\b(?:https?|ftp):\/\/[^\s)>"]+)|((?:\d{1,3}\.){3}\d{1,3}(?::\d+)?)|(\b\d+(?:\.\d+)?(?:ms|s|m|h|d|MB|GB|KB|TB|%)?(?:\b|$))/g;

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }

    if (match[1]) {
      parts.push(
        <span key={match.index} className="page-resource-logs__hl-string text-green-400">
          {match[1]}
        </span>,
      );
    } else if (match[2]) {
      parts.push(
        <span key={match.index} className="page-resource-logs__hl-url text-blue-400">
          {match[2]}
        </span>,
      );
    } else if (match[3]) {
      parts.push(
        <span key={match.index} className="page-resource-logs__hl-ip text-cyan-400">
          {match[3]}
        </span>,
      );
    } else if (match[4]) {
      parts.push(
        <span key={match.index} className="page-resource-logs__hl-number text-orange-400">
          {match[4]}
        </span>,
      );
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts.length > 0 ? parts : [text];
}

// ── Log row ────────────────────────────────────────────────────────────

function LogRow({
  log,
  expanded,
  isNew,
  onToggleExpand,
  onContextMenu,
}: {
  log: LogLine;
  expanded: boolean;
  isNew: boolean;
  onToggleExpand: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const level = log.level as Level | null;
  const levelColor = level ? LEVEL_COLORS[level] : null;

  const formattedTime = useMemo(() => {
    if (log.timestamp == null) return null;
    const d = new Date(log.timestamp);
    return d.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }, [log.timestamp]);

  const formattedJson = useMemo(() => {
    if (!log.isJson || !expanded) return null;
    try {
      return JSON.stringify(JSON.parse(log.line), null, 2);
    } catch {
      return log.line;
    }
  }, [log.isJson, expanded, log.line]);

  const jsonPreview = useMemo(() => {
    if (!log.isJson) return log.line;
    try {
      const obj = JSON.parse(log.line);
      return String(obj.message || obj.msg || obj.error || log.line);
    } catch {
      return log.line;
    }
  }, [log.isJson, log.line]);

  const highlighted = useMemo(() => highlightLine(log.line), [log.line]);

  const highlightedJson = useMemo(() => {
    if (!formattedJson) return null;
    return highlightLine(formattedJson);
  }, [formattedJson]);

  const isError = level === "ERROR" || level === "FATAL";

  return (
    <div className="page-resource-logs__row group" onContextMenu={onContextMenu}>
      <div
        className={`page-resource-logs__row-main flex items-start leading-relaxed pr-3 py-px hover:bg-foreground/[0.03] ${
          isError ? "bg-red-500/[0.03]" : ""
        } ${isNew ? "bg-primary/[0.04]" : ""}`}
      >
        {/* Level indicator bar */}
        <div className="page-resource-logs__level-bar w-[3px] shrink-0 self-stretch mr-1">
          {levelColor && (
            <div className={`page-resource-logs__level-bar-fill w-full h-full ${levelColor} rounded-full`} />
          )}
        </div>

        {/* Line number */}
        <span className="page-resource-logs__line-num shrink-0 text-right pr-3 opacity-70 select-none tabular-nums text-sm">
          {log.lineNumber}
        </span>

        {/* Timestamp */}
        {formattedTime && (
          <span className="page-resource-logs__timestamp shrink-0 pr-3 opacity-70 tabular-nums">
            {formattedTime}
          </span>
        )}

        {/* Message */}
        <span className="page-resource-logs__message flex-1 min-w-0 break-all whitespace-pre-wrap">
          {log.isJson ? (
            <span className="page-resource-logs__json-toggle inline-flex items-center gap-1">
              <button
                type="button"
                onClick={onToggleExpand}
                className="page-resource-logs__expand-btn inline-flex items-center opacity-70 hover:opacity-100 cursor-pointer"
                aria-label={expanded ? "Collapse JSON" : "Expand JSON"}
              >
                {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
              <span className="opacity-80">{jsonPreview}</span>
            </span>
          ) : (
            highlighted
          )}
        </span>
      </div>

      {/* Expanded JSON — mono only here */}
      {expanded && formattedJson && (
        <div className="page-resource-logs__json-expanded ml-14 mr-3 mb-1 rounded bg-muted/30 p-3 whitespace-pre-wrap break-all overflow-x-auto border border-border/30">
          {highlightedJson}
        </div>
      )}
    </div>
  );
}

// ── Level toggle button ────────────────────────────────────────────────

function LevelToggle({
  level,
  active,
  onToggle,
}: {
  level: Level;
  active: boolean;
  onToggle: () => void;
}) {
  const bg = LEVEL_COLORS[level];
  const border = LEVEL_BORDER[level];

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={`Filter ${level} logs`}
      aria-pressed={active}
      className={`page-resource-logs__level-toggle inline-flex items-center gap-1 h-6 px-1.5 rounded-md border cursor-pointer select-none ${
        active
          ? `${border} bg-background`
          : "border-border/40 bg-background opacity-70"
      }`}
    >
      <span
        className={`page-resource-logs__level-dot w-2 h-2 rounded-full ${
          active ? bg : "bg-muted-foreground/30"
        }`}
      />
      <span className={active ? "" : "line-through opacity-80"}>{level}</span>
    </button>
  );
}

// ── Advanced filter popover ────────────────────────────────────────────

function AdvancedFilter({
  open,
  onClose,
  anchorRef,
  timestampFrom,
  timestampTo,
  excludePattern,
  onTimestampFromChange,
  onTimestampToChange,
  onExcludePatternChange,
}: {
  open: boolean;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  timestampFrom: string;
  timestampTo: string;
  excludePattern: string;
  onTimestampFromChange: (v: string) => void;
  onTimestampToChange: (v: string) => void;
  onExcludePatternChange: (v: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handle = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) &&
          anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", handle);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handle);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;

  return (
    <div
      ref={ref}
      className="page-resource-logs__advanced-filter absolute top-full right-0 mt-1 z-40 w-[280px] rounded-lg border border-border/50 bg-popover/95 backdrop-blur-xl shadow-md shadow-black/15 p-3 space-y-3"
    >
      <div className="page-resource-logs__filter-section space-y-1">
        <label className="page-resource-logs__filter-label block opacity-80 font-medium">Time Range</label>
        <div className="page-resource-logs__filter-time-row flex items-center gap-2">
          <Input
            size="sm"
            value={timestampFrom}
            onChange={(e) => onTimestampFromChange(e.target.value)}
            placeholder="From (HH:MM:SS)"
            className="page-resource-logs__filter-from flex-1"
          />
          <span className="page-resource-logs__filter-dash opacity-70">&ndash;</span>
          <Input
            size="sm"
            value={timestampTo}
            onChange={(e) => onTimestampToChange(e.target.value)}
            placeholder="To (HH:MM:SS)"
            className="page-resource-logs__filter-to flex-1"
          />
        </div>
      </div>

      <div className="page-resource-logs__filter-section space-y-1">
        <label className="page-resource-logs__filter-label block opacity-80 font-medium">Exclude Pattern</label>
        <Input
          size="sm"
          value={excludePattern}
          onChange={(e) => onExcludePatternChange(e.target.value)}
          placeholder="Regex to exclude..."
          className="page-resource-logs__filter-exclude"
        />
      </div>

      <div className="page-resource-logs__filter-actions flex justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            onTimestampFromChange("");
            onTimestampToChange("");
            onExcludePatternChange("");
          }}
          className="page-resource-logs__filter-clear px-2"
        >
          Clear
        </Button>
      </div>
    </div>
  );
}

// ── Main page component ────────────────────────────────────────────────

export default function ResourceLogsPage() {
  const ctx = useAppletCtx();
  const { resourceId } = useTabParams<{ resourceId: string }>();

  // Persisted UI state — backed by `defineAppletState` atoms via App.tsx.
  const [persistedSidebarWidth, setPersistedSidebarWidth] = useAtom(sidebarWidthAtom);
  const [sidebarCollapsed, setSidebarCollapsed] = useAtom(sidebarCollapsedAtom);
  const [search, setSearch] = useAtom(searchAtom);
  const [enabledLevelsList, setEnabledLevelsList] = useAtom(enabledLevelsAtom);
  // Derived Set view — atom stores Level[] (JSON-friendly), components
  // want O(1) `has`/`size` reads.
  const enabledLevels = useMemo(() => new Set(enabledLevelsList as Level[]), [enabledLevelsList]);
  const [tailing, setTailing] = useAtom(tailingAtom);
  const [activeEntryId, setActiveEntryId] = useAtom(activeEntryIdAtom);
  const [showAdvancedFilter, setShowAdvancedFilter] = useAtom(showAdvancedFilterAtom);
  const [timestampFrom, setTimestampFrom] = useAtom(timestampFromAtom);
  const [timestampTo, setTimestampTo] = useAtom(timestampToAtom);
  const [excludePattern, setExcludePattern] = useAtom(excludePatternAtom);

  const [lines, setLines] = useState<LogLine[]>([]);
  const [connected, setConnected] = useState(false);
  const [initialDone, setInitialDone] = useState(false);
  const [expandedLines, setExpandedLines] = useState<Set<number>>(new Set());

  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [resourceType, setResourceType] = useState<string>("");
  const [resourceName, setResourceName] = useState<string>("");
  const isWordPress = resourceType === "wordpress";

  // New line tracking
  const [newLineThreshold, setNewLineThreshold] = useState<number>(0);

  // Context menu state
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);

  const advancedFilterBtnRef = useRef<HTMLButtonElement>(null);

  const hasAdvancedFilter = timestampFrom || timestampTo || excludePattern;

  const scrollRef = useRef<HTMLDivElement>(null);
  const bufferRef = useRef<LogLine[]>([]);
  const flushTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tailingRef = useRef(tailing);
  tailingRef.current = tailing;
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const initialDoneRef = useRef(false);

  // Derive active entry for stable effect deps
  const activeEntry = useMemo(
    () => entries.find((e) => e.id === activeEntryId) ?? null,
    [entries, activeEntryId],
  );

  // ── Sidebar resize ──────────────────────────────────────────────────

  const { size: sidebarWidth, handleProps: sidebarHandleProps, setSize: setSidebarSize } = useResize({
    defaultSize: persistedSidebarWidth || 180,
    min: 140,
    max: 320,
    edge: "right",
    onResizeEnd: (w) => setPersistedSidebarWidth(w),
  });

  // After hydrate the atom may differ from the seed `useResize` captured
  // at mount. Re-sync the uncontrolled hook so the column shows the
  // persisted width. Track last-applied so user drags don't get clobbered.
  const lastSyncedSidebarRef = useRef<number>(persistedSidebarWidth);
  useEffect(() => {
    if (persistedSidebarWidth !== lastSyncedSidebarRef.current) {
      lastSyncedSidebarRef.current = persistedSidebarWidth;
      setSidebarSize(persistedSidebarWidth);
    }
  }, [persistedSidebarWidth, setSidebarSize]);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(!sidebarCollapsed);
  }, [setSidebarCollapsed, sidebarCollapsed]);

  // ── Flush buffer into state ──────────────────────────────────────────

  const flushBuffer = useCallback(() => {
    if (bufferRef.current.length === 0) return;
    const batch = bufferRef.current;
    bufferRef.current = [];

    setLines((prev) => {
      const next = [...prev, ...batch];
      if (next.length > MAX_LINES) {
        return next.slice(next.length - MAX_LINES);
      }
      return next;
    });

    // Mark new lines for highlight
    setNewLineThreshold(Date.now());
  }, []);

  // ── Load entries from resource configJson ─────────────────────────────

  const loadEntries = useCallback(() => {
    if (!resourceId) return;
    setLoadingEntries(true);
    (ctx.sdk.resources!.get(resourceId) as Promise<{ configJson: string; resourceType: string; name: string } | null>)
      .then((resource) => {
        if (!resource) return;
        setResourceType(resource.resourceType);
        setResourceName(resource.name);
        try {
          const config = JSON.parse(resource.configJson);
          const loadedEntries: LogEntry[] = config.entries || [];

          // Backwards compatibility: migrate old single-entry configs
          if (!config.entries) {
            if (config.filePath) {
              const parts = config.filePath.split(/[/\\]/);
              loadedEntries.push({
                id: crypto.randomUUID(),
                label: parts[parts.length - 1] || "Log File",
                source: "local",
                filePath: config.filePath,
              });
            } else if (config.url) {
              let label: string;
              try { label = new URL(config.url).hostname; } catch { label = "API Logs"; }
              loadedEntries.push({
                id: crypto.randomUUID(),
                label,
                source: "api",
                url: config.url,
                authType: config.authType,
                headerName: config.headerName,
                pollIntervalSec: config.pollIntervalSec,
              });
            }
          }

          setEntries(loadedEntries);
          if (loadedEntries.length > 0) {
            setActiveEntryId((prev) => prev || loadedEntries[0].id);
          }
        } catch (err) {
          console.error("[logs] Failed to parse config:", err);
        }
        setLoadingEntries(false);
      })
      .catch((err) => {
        console.error("[logs] Failed to load resource:", err);
        setLoadingEntries(false);
      });
  }, [resourceId]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  // ── Entry select handler ────────────────────────────────────────────

  const handleEntrySelect = useCallback((id: string) => {
    setActiveEntryId((prev) => {
      if (id === prev) return prev;
      return id;
    });
    setLines([]);
    setExpandedLines(new Set());
    setInitialDone(false);
    initialDoneRef.current = false;
    setTailing(true);
    setNewLineThreshold(0);
  }, []);

  // ── Remove entry handler ────────────────────────────────────────────

  const handleRemoveEntry = useCallback(async (entryId: string) => {
    const currentEntries = entriesRef.current;
    const entry = currentEntries.find((e) => e.id === entryId);
    if (!entry) return;

    const updated = currentEntries.filter((e) => e.id !== entryId);
    try {
      await ctx.sdk.resources!.update(resourceId, { configJson: JSON.stringify({ entries: updated }) });

      if (entry.source === "api" && entry.authType && entry.authType !== "none") {
        await ctx.sdk.logFiles?.deleteSecret(entry.id).catch(() => {});
      }

      // Activity log — rule #4. Emit after the resource update + credential
      // cleanup so the audit trail reflects the persisted state. Failure is
      // non-fatal (the user-visible mutation already succeeded).
      try {
        await ctx.events.emit("activity.log", {
          title: "Removed log entry",
          severity: "info",
          resourceId,
          message: `${entry.source}:${entry.id}`,
        });
      } catch (e) {
        console.warn("[logs] activity.log emit failed:", e);
      }

      setEntries(updated);
      setActiveEntryId((prev) => {
        if (prev === entryId) {
          setLines([]);
          setExpandedLines(new Set());
          setInitialDone(false);
          return updated.length > 0 ? updated[0].id : null;
        }
        return prev;
      });

    } catch (err) {
      console.error("[logs] Failed to remove entry:", err);
    }
  }, [ctx, resourceId]);

  // ── Start/stop log stream + listeners (local + API only) ─────────────

  useEffect(() => {
    if (!resourceId || !activeEntry || activeEntry.source === "wordpress") return;

    let cancelled = false;
    bufferRef.current = [];

    const streamParams: Record<string, unknown> = { resourceId };
    if (activeEntry.source === "local" && activeEntry.filePath) {
      streamParams.filePath = activeEntry.filePath;
    } else if (activeEntry.source === "api" && activeEntry.url) {
      streamParams.apiUrl = activeEntry.url;
      streamParams.apiAuthType = activeEntry.authType || "none";
      streamParams.apiHeaderName = activeEntry.headerName;
      streamParams.apiPollIntervalSec = activeEntry.pollIntervalSec;
      streamParams.apiEntryId = activeEntry.id;
    }

    // Core's log stream for this Resource (ctx.sdk.logFiles, scope logs:read).
    const { resourceId: _rid, ...source } = streamParams;
    void _rid;
    let stopListening: (() => void) | null = null;
    const logFiles = ctx.sdk.logFiles;
    if (logFiles) {
      logFiles
        .follow(
          source,
          (payload) => {
            if (cancelled) return;
            if (Array.isArray(payload)) bufferRef.current.push(...(payload as LogLine[]));
            else bufferRef.current.push(payload as LogLine);
          },
          () => {
            if (!cancelled) {
              setInitialDone(true);
              // Set threshold so only lines after initial load are "new"
              setNewLineThreshold(Date.now());
            }
          },
        )
        .then((stop) => {
          if (cancelled) stop();
          else {
            stopListening = stop;
            setConnected(true);
          }
        })
        .catch((err) => {
          console.error("[logs] Failed to start stream:", err);
        });
    }

    flushTimerRef.current = setInterval(flushBuffer, FLUSH_INTERVAL_MS);

    return () => {
      cancelled = true;
      if (flushTimerRef.current) {
        clearInterval(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      bufferRef.current = [];
      void ctx.sdk.logFiles?.stop().catch(() => {});
      stopListening?.();
      setConnected(false);
      setInitialDone(false);
    };
  }, [ctx, resourceId, activeEntry, flushBuffer]);

  // ── WordPress frontend polling ──────────────────────────────────────

  useEffect(() => {
    if (!resourceId || !activeEntry || activeEntry.source !== "wordpress") return;
    if (!activeEntry.wpResourceId || !activeEntry.wpLogPath) return;

    let cancelled = false;
    let lastLineCount = 0;
    let consecutiveErrors = 0;
    const MAX_CONSECUTIVE_ERRORS = 3;
    const interval = (activeEntry.pollIntervalSec || 5) * 1000;
    let timer: ReturnType<typeof setInterval> | null = null;

    bufferRef.current = [];
    initialDoneRef.current = false;
    setConnected(true);

    const poll = async () => {
      if (cancelled) return;
      try {
        const resp = await invokeWordPressApi<{ result: { result: string; filePath?: string } }>(ctx, {
          resourceId: activeEntry.wpResourceId ?? "",
          func: "getErrorLogContent",
          params: { path: activeEntry.wpLogPath, type: "bottom", lines: 200 },
        });
        if (cancelled) return;

        consecutiveErrors = 0;
        const data = resp.result ?? (resp as any);
        const rawLines = (data.result || "").split("\n").filter(Boolean);

        if (rawLines.length > lastLineCount || lastLineCount === 0) {
          const newRaw = lastLineCount === 0 ? rawLines : rawLines.slice(lastLineCount);
          const parsed = newRaw.map((line, i) => parsePhpLogLine(line, lastLineCount + i + 1));
          bufferRef.current.push(...parsed);
          lastLineCount = rawLines.length;

          if (!initialDoneRef.current) {
            setInitialDone(true);
            initialDoneRef.current = true;
            setNewLineThreshold(Date.now());
          }
        }
      } catch (err) {
        consecutiveErrors++;
        console.error(`[logs] WP poll failed (${consecutiveErrors}/${MAX_CONSECUTIVE_ERRORS}):`, err);
        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS && timer) {
          console.warn("[logs] Too many consecutive errors, stopping poll.");
          clearInterval(timer);
          timer = null;
          setConnected(false);
        }
      }
    };

    poll();
    timer = setInterval(poll, interval);
    flushTimerRef.current = setInterval(flushBuffer, FLUSH_INTERVAL_MS);

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      if (flushTimerRef.current) {
        clearInterval(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      bufferRef.current = [];
      setConnected(false);
      setInitialDone(false);
      initialDoneRef.current = false;
    };
  }, [resourceId, activeEntry, flushBuffer]);

  // ── Clear new-line highlight after window ─────────────────────────────

  useEffect(() => {
    if (!newLineThreshold) return;
    const timer = setTimeout(() => setNewLineThreshold(0), NEW_LINE_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [newLineThreshold]);

  // ── Level toggle ─────────────────────────────────────────────────────

  const toggleLevel = useCallback((level: Level) => {
    setEnabledLevelsList((prev) => {
      const set = new Set(prev as Level[]);
      if (set.has(level)) set.delete(level);
      else set.add(level);
      // Keep canonical ALL_LEVELS order so the persisted array is stable
      // (avoids spurious snapshot diffs).
      return ALL_LEVELS.filter((l) => set.has(l));
    });
  }, [setEnabledLevelsList]);

  // ── Toggle JSON expansion ────────────────────────────────────────────

  const toggleExpanded = useCallback((lineNumber: number) => {
    setExpandedLines((prev) => {
      const next = new Set(prev);
      if (next.has(lineNumber)) {
        next.delete(lineNumber);
      } else {
        next.add(lineNumber);
      }
      return next;
    });
  }, []);

  // ── Context menu handler ──────────────────────────────────────────────

  const handleRowContextMenu = useCallback((e: React.MouseEvent, log: LogLine) => {
    e.preventDefault();
    e.stopPropagation();

    const items: ContextMenuItem[] = [];

    // Selection-based copy — show first when user has selected text
    const sel = window.getSelection()?.toString().trim();
    if (sel) {
      items.push(
        {
          label: "Copy Selection",
          icon: Copy,
          shortcut: "\u2318C",
          onAction: () => {
            navigator.clipboard.writeText(sel);
          },
        },
        { label: "", separator: true, onAction: () => {} },
      );
    }

    items.push(
      {
        label: "Copy Line",
        icon: Copy,
        shortcut: sel ? "" : "\u2318C",
        onAction: () => {
          navigator.clipboard.writeText(log.line);
        },
      },
      {
        label: "Copy with Timestamp",
        icon: ClipboardCopy,
        onAction: () => {
          const ts = log.timestamp
            ? new Date(log.timestamp).toLocaleTimeString("en-US", { hour12: false })
            : "";
          const level = log.level ? `[${log.level}] ` : "";
          navigator.clipboard.writeText(`${ts} ${level}${log.line}`);
        },
      },
    );

    if (log.isJson) {
      items.push({
        label: "Copy as Pretty JSON",
        icon: ClipboardCopy,
        onAction: () => {
          try {
            navigator.clipboard.writeText(JSON.stringify(JSON.parse(log.line), null, 2));
          } catch {
            navigator.clipboard.writeText(log.line);
          }
        },
      });
    }

    items.push(
      { label: "", separator: true, onAction: () => {} },
      {
        label: `Filter by "${log.level || "—"}"`,
        icon: Search,
        disabled: !log.level,
        onAction: () => {
          if (log.level) {
            setEnabledLevelsList([log.level as Level]);
          }
        },
      },
    );

    setCtxMenu({ x: e.clientX, y: e.clientY, items });
  }, [setEnabledLevelsList]);

  // ── Filtered lines ──────────────────────────────────────────────────

  const filteredLines = useMemo(() => {
    let result = lines;

    // Level filter
    if (enabledLevels.size < ALL_LEVELS.length) {
      result = result.filter((l) => {
        if (!l.level) return true;
        return enabledLevels.has(l.level as Level);
      });
    }

    // Search filter
    if (search.trim()) {
      const term = search.trim();
      let regex: RegExp | null = null;
      try {
        regex = new RegExp(term, "i");
      } catch {}

      result = result.filter((l) => {
        if (regex) return regex.test(l.line);
        return l.line.toLowerCase().includes(term.toLowerCase());
      });
    }

    // Timestamp range filter
    if (timestampFrom || timestampTo) {
      const fromParts = timestampFrom ? timestampFrom.split(":").map(Number) : null;
      const toParts = timestampTo ? timestampTo.split(":").map(Number) : null;

      const fromSec = fromParts && fromParts.length >= 2
        ? (fromParts[0] || 0) * 3600 + (fromParts[1] || 0) * 60 + (fromParts[2] || 0)
        : null;
      const toSec = toParts && toParts.length >= 2
        ? (toParts[0] || 0) * 3600 + (toParts[1] || 0) * 60 + (toParts[2] || 0)
        : null;

      result = result.filter((l) => {
        if (l.timestamp == null) return true;
        const d = new Date(l.timestamp);
        const sec = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
        if (fromSec != null && sec < fromSec) return false;
        if (toSec != null && sec > toSec) return false;
        return true;
      });
    }

    // Exclude pattern
    if (excludePattern.trim()) {
      try {
        const excludeRegex = new RegExp(excludePattern.trim(), "i");
        result = result.filter((l) => !excludeRegex.test(l.line));
      } catch {}
    }

    return result;
  }, [lines, enabledLevels, search, timestampFrom, timestampTo, excludePattern]);

  // ── Virtual scrolling ────────────────────────────────────────────────

  const virtualizer = useVirtualizer({
    count: filteredLines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 24,
    overscan: 30,
  });

  // ── Auto-scroll when tailing ─────────────────────────────────────────

  // Skip auto-scroll during initial load to prevent flickering from
  // repeated buffer flushes. Once initialDone is true, scroll to bottom
  // once and then continue auto-scrolling for live tail lines.
  useEffect(() => {
    if (tailing && initialDone && filteredLines.length > 0) {
      virtualizer.scrollToIndex(filteredLines.length - 1, { align: "end" });
    }
  }, [filteredLines.length, tailing, initialDone, virtualizer]);

  // ── Detect manual scroll to pause tailing ────────────────────────────

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const onScroll = () => {
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 50;
      if (!atBottom && tailingRef.current) {
        setTailing(false);
      }
    };

    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  // ── Re-measure virtualizer when filtered list changes ───────────────

  useEffect(() => {
    virtualizer.measure();
  }, [filteredLines, virtualizer]);

  // ── Tail button handler ──────────────────────────────────────────────

  const handleTailToggle = useCallback(() => {
    const enabling = !tailingRef.current;
    setTailing(enabling);
    if (enabling && filteredLines.length > 0) {
      virtualizer.scrollToIndex(filteredLines.length - 1, { align: "end" });
    }
  }, [filteredLines.length, virtualizer]);

  // ── Render ───────────────────────────────────────────────────────────

  if (!resourceId) {
    return (
      <div className="page-resource-logs h-full bg-background flex items-center justify-center">
        <span>No applet selected</span>
      </div>
    );
  }

  return (
    <>
      <div className="page-resource-logs flex h-full bg-background">
        {/* Left column: entry list (collapsible + resizable) */}
        {!sidebarCollapsed && (
          <div
            className="page-resource-logs__sidebar relative shrink-0 border-r border-border/40 flex flex-col overflow-hidden"
            style={{ width: sidebarWidth }}
          >
            <div className="page-resource-logs__sidebar-header px-2 py-1.5 border-b border-border/40 flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={toggleSidebar}
                className="page-resource-logs__sidebar-collapse opacity-70 hover:opacity-100 cursor-pointer p-0.5 rounded hover:bg-accent/30"
                aria-label="Collapse sidebar"
              >
                <PanelLeftClose size={14} />
              </button>
              <span className="page-resource-logs__sidebar-title flex-1 font-medium opacity-80 select-none truncate">
                Sources
              </span>
              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="page-resource-logs__add-entry-btn opacity-70 hover:opacity-100 cursor-pointer p-0.5 rounded hover:bg-accent/30"
                aria-label="Add log entry"
              >
                <Plus size={14} />
              </button>
            </div>

            <div className="page-resource-logs__sidebar-items flex-1 overflow-y-auto py-0.5">
              {loadingEntries ? (
                <div className="page-resource-logs__sidebar-loading px-3 py-2 opacity-70">Loading...</div>
              ) : entries.length === 0 ? (
                <div className="page-resource-logs__sidebar-empty flex flex-col items-center justify-center h-full px-3 opacity-70 text-center gap-2">
                  <ScrollText size={20} className="opacity-70" />
                  <p className="font-medium">No log sources</p>
                  <p className="opacity-80 max-w-[160px]">
                    {isWordPress
                      ? "Add a PHP error log from this WordPress site to start monitoring"
                      : "Add a local file or API endpoint to start viewing logs"}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowAddModal(true)}
                    className="mt-1"
                  >
                    <Plus size={13} />
                    {isWordPress ? "Add Log" : "Add Logs"}
                  </Button>
                </div>
              ) : (
                entries.map((entry) => {
                  const isActive = activeEntryId === entry.id;
                  return (
                    <div
                      key={entry.id}
                      className={`page-resource-logs__entry group flex items-center gap-1.5 w-full px-2 py-1 ${
                        isActive
                          ? "bg-accent/60"
                          : "hover:bg-accent/30"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleEntrySelect(entry.id)}
                        className="page-resource-logs__entry-btn flex items-center gap-1.5 flex-1 min-w-0 cursor-pointer"
                      >
                        {entry.source === "wordpress" ? (
                          <Unplug size={12} className={`shrink-0 ${isActive ? "opacity-90" : "opacity-70"}`} />
                        ) : entry.source === "api" ? (
                          <Globe size={12} className={`shrink-0 ${isActive ? "opacity-90" : "opacity-70"}`} />
                        ) : (
                          <ScrollText size={12} className={`shrink-0 ${isActive ? "opacity-90" : "opacity-70"}`} />
                        )}
                        <span className={`truncate ${isActive ? "" : "opacity-80"}`}>{entry.label}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveEntry(entry.id)}
                        className="page-resource-logs__entry-remove invisible group-hover:visible opacity-70 hover:opacity-100 cursor-pointer shrink-0 p-0.5 rounded hover:bg-destructive/10"
                        aria-label={`Remove ${entry.label}`}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <ResizeHandle edge="right" {...sidebarHandleProps} />
          </div>
        )}

        {/* Right column: viewer */}
        <div className="page-resource-logs__viewer flex-1 min-w-0 flex flex-col">
          {/* Toolbar */}
          <div className="page-resource-logs__toolbar flex items-center gap-1.5 px-2 py-1 border-b border-border/40 shrink-0 select-none">
            {sidebarCollapsed && (
              <button
                type="button"
                onClick={toggleSidebar}
                className="page-resource-logs__sidebar-expand opacity-70 hover:opacity-100 cursor-pointer p-0.5 rounded hover:bg-accent/30"
                aria-label="Expand sidebar"
              >
                <PanelLeft size={14} />
              </button>
            )}

            {/* Search */}
            <div className="page-resource-logs__search relative flex-1 max-w-[220px]">
              <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 opacity-70 pointer-events-none" />
              <Input
                size="sm"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter..."
                className="page-resource-logs__search-input pl-7"
              />
            </div>

            {/* Level toggles */}
            <div className="page-resource-logs__level-filters flex items-center gap-0.5">
              {ALL_LEVELS.map((level) => (
                <LevelToggle
                  key={level}
                  level={level}
                  active={enabledLevels.has(level)}
                  onToggle={() => toggleLevel(level)}
                />
              ))}
            </div>

            {/* Advanced filter */}
            <div className="page-resource-logs__advanced-filter-wrap relative">
              <button
                ref={advancedFilterBtnRef}
                type="button"
                onClick={() => setShowAdvancedFilter((v) => !v)}
                className={`page-resource-logs__advanced-filter-btn p-1 rounded-md cursor-pointer ${
                  hasAdvancedFilter
                    ? "bg-primary/10 text-primary"
                    : "opacity-70 hover:opacity-100 hover:bg-accent/30"
                }`}
                aria-label="Advanced filters"
              >
                <SlidersHorizontal size={14} />
              </button>
              <AdvancedFilter
                open={showAdvancedFilter}
                onClose={() => setShowAdvancedFilter(false)}
                anchorRef={advancedFilterBtnRef}
                timestampFrom={timestampFrom}
                timestampTo={timestampTo}
                excludePattern={excludePattern}
                onTimestampFromChange={setTimestampFrom}
                onTimestampToChange={setTimestampTo}
                onExcludePatternChange={setExcludePattern}
              />
            </div>

            {/* Spacer + status + tail */}
            <div className="page-resource-logs__toolbar-right flex items-center gap-2 ml-auto">
              <span className="page-resource-logs__connection-status flex items-center gap-1 opacity-70">
                <Circle
                  size={6}
                  className={connected ? "fill-emerald-500 text-emerald-500" : "fill-red-400 text-red-400"}
                />
                {connected ? "Live" : "Off"}
              </span>

              <Button
                variant={tailing ? "default" : "outline"}
                size="sm"
                onClick={handleTailToggle}
                className="page-resource-logs__tail-btn h-6 px-2"
              >
                {tailing ? "Tailing" : "Paused"}
              </Button>

              <button
                type="button"
                onClick={() => {
                  setTailing(true);
                  if (filteredLines.length > 0) {
                    virtualizer.scrollToIndex(filteredLines.length - 1, { align: "end" });
                  }
                }}
                className="page-resource-logs__jump-latest p-1 rounded-md opacity-70 hover:opacity-100 hover:bg-accent/30 cursor-pointer"
                aria-label="Jump to latest"
              >
                <ArrowDownToLine size={14} />
              </button>
            </div>
          </div>

          {/* Log lines */}
          <div
            ref={scrollRef}
            className="page-resource-logs__lines flex-1 overflow-y-auto overflow-x-hidden"
          >
            {filteredLines.length === 0 && initialDone ? (
              <div className="page-resource-logs__empty flex items-center justify-center h-full opacity-70">
                {lines.length === 0 ? "No log lines yet" : "No lines match current filters"}
              </div>
            ) : (
              <div
                className="page-resource-logs__virtual-container"
                style={{ position: "relative", height: virtualizer.getTotalSize(), width: "100%" }}
              >
                {virtualizer.getVirtualItems().map((virtualRow) => {
                  const log = filteredLines[virtualRow.index];
                  const isNew = initialDone && newLineThreshold > 0 && log.timestamp != null && log.timestamp >= newLineThreshold;
                  return (
                    <div
                      key={log.lineNumber}
                      ref={virtualizer.measureElement}
                      data-index={virtualRow.index}
                      className="page-resource-logs__virtual-row"
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        width: "100%",
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                    >
                      <LogRow
                        log={log}
                        expanded={expandedLines.has(log.lineNumber)}
                        isNew={isNew}
                        onToggleExpand={() => toggleExpanded(log.lineNumber)}
                        onContextMenu={(e) => handleRowContextMenu(e, log)}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

        </div>
      </div>

      {/* Status row: a framed page draws its own footer. */}
      <div
        className="page-resource-logs__footer flex items-center justify-between gap-3 border-t border-border px-3"
        style={{ height: "var(--toolbar-height, 32px)" }}
      >
        <span className="page-resource-logs__footer-left flex items-center gap-3 truncate">
          {activeEntry?.label && <span className="page-resource-logs__footer-label truncate">{activeEntry.label}</span>}
          <span className="page-resource-logs__footer-status flex items-center gap-1">
            <Circle
              size={6}
              className={connected ? "fill-emerald-500 text-emerald-500" : "fill-red-400 text-red-400"}
            />
            {connected ? "Live" : "Disconnected"}
          </span>
        </span>
        <span className="page-resource-logs__footer-lines tabular-nums">
          {filteredLines.length === lines.length
            ? `${lines.length.toLocaleString()} lines`
            : `${filteredLines.length.toLocaleString()} / ${lines.length.toLocaleString()} lines`}
        </span>
      </div>

      {/* Context menu */}
      <ContextMenu state={ctxMenu} onClose={() => setCtxMenu(null)} />

      <AddLogEntryModal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        resourceId={resourceId!}
        existingEntries={entries}
        onEntriesAdded={(newEntries) => {
          setEntries((prev) => [...prev, ...newEntries]);
          if (!activeEntryId && newEntries.length > 0) {
            setActiveEntryId(newEntries[0].id);
          }
          // Activity log — rule #4. AddLogEntryModal already persisted
          // the entries (and any credentials) before invoking us.
          ctx.events
            .emit("activity.log", {
              title: `Added ${newEntries.length} log ${newEntries.length === 1 ? "entry" : "entries"}`,
              severity: "info",
              resourceId,
              message: newEntries.map((e) => `${e.source}:${e.id}`).join(", "),
            })
            ?.catch?.((e: unknown) =>
              console.warn("[logs] activity.log emit failed:", e),
            );
        }}
        wpResourceId={isWordPress ? resourceId! : undefined}
        wpResourceName={isWordPress ? resourceName : undefined}
      />
    </>
  );
}
