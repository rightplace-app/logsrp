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
  viewAtom,
  closedSectionsAtom,
  bookmarksAtom,
} from "../state/atoms.js";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useSidebarHost } from "@rightplace/applet-sdk/v2";
import { useTabParams } from "../compat/useTabParams.js";
import { useAppletCtx } from "../compat/appletCtx.js";
import {
  Input,
  Button,
  SegmentedToggle,
  useResize,
  ResizeHandle,
  ContextMenu,
  type ContextMenuState,
  type ContextMenuItem,
  useToast,
} from "@rightplace/ui";
import {
  Search,
  ChevronRight,
  ChevronDown,
  ArrowDown,
  ArrowUp,
  Circle,
  ScrollText,
  Plus,
  X,
  PanelLeftClose,
  PanelLeft,
  Globe,
  Unplug,
  ListFilter,
  Layers,
  Bot,
  Copy,
  ClipboardCopy,
  ArrowDownToLine,
  Bell,
  BellOff,
  Bookmark as BookmarkIcon,
  Check,
  Star,
} from "lucide-react";
import { invokeWordPressApi } from "../lib/wpApi.js";
import { formatLogTime } from "../lib/log-format.js";
import { addLines, readLine, trimWaiting, type LogLine, type RawLogLine } from "../lib/log-lines.js";
import { copyForAgent, groupContext, lineContext, type LogContext } from "../lib/agent-context.js";
import { buildLogsFooter, logSourceLocation } from "../lib/logs-footer.js";
import { LEVEL_CHIP, LEVEL_COLORS, LEVEL_LABEL, isErrorLevel } from "../lib/log-levels.js";
import { useLogGroups } from "../lib/use-log-groups.js";
import { bookmarkKey, makeBookmark, type Bookmark } from "../lib/bookmarks.js";
import { isUnseen, kindId, unseenCount, type KindState } from "../lib/error-alerts.js";
import { useErrorAlerts, useKeepPage, useLinkedLog } from "../lib/use-error-alerts.js";
import { createLineGate, streamSource } from "../lib/log-stream.js";
import { updateConfig } from "../lib/logs-config.js";
import {
  describeConditions, hasConditions, NO_CONDITIONS, readSearches, sameConditions, type SavedSearch, type SearchConditions,
} from "../lib/saved-searches.js";
import { ErrorWatch } from "../components/ErrorWatch.js";
import { SearchNameModal } from "../components/SearchNameModal.js";
import { groupKeyOf, type LogGroup } from "../lib/log-groups.js";
import { buildTimeline, findFrom, type TimeRange } from "../lib/log-timeline.js";
import { GroupMessage, LogGroups } from "../components/LogGroups.js";
import { LogTimeline } from "../components/LogTimeline.js";
import { ALL_LOGS_ID, buildLogsSidebarModel, dispatchLogsSidebarAction, type LogsSidebarHandlers } from "../lib/logs-host-sidebar.js";
import AddLogEntryModal, { type LogEntry } from "../AddLogEntryModal";

// ── Types ──────────────────────────────────────────────────────────────

type Level = "DEBUG" | "INFO" | "WARN" | "ERROR" | "FATAL";

const ALL_LEVELS: Level[] = ["DEBUG", "INFO", "WARN", "ERROR", "FATAL"];

const MAX_LINES = 50_000;
const FLUSH_INTERVAL_MS = 100;
/** Reading waiting lines may take this much of each interval, so a long log does not hold the page. */
const READ_BUDGET_MS = 40;
const NEW_LINE_WINDOW_MS = 2000;
const MAX_BOOKMARKS = 500;
const CLOSE_WAIT_MS = 3000;

// ── PHP log line parser ─────────────────────────────────────────────────

function parsePhpLogLine(raw: string, lineNumber: number): RawLogLine {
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

// ── Message highlighting ───────────────────────────────────────────────

// Only what a reader looks for: quoted paths and values, and links.
function highlightLine(text: string): React.ReactNode[] {
  return text.split(/("(?:[^"\\]|\\.)*"|\b(?:https?|ftp):\/\/[^\s)>"]+)/g).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <span key={i} className={`page-resource-logs__hl ${part.startsWith('"') ? "text-emerald-600" : "text-blue-500"}`}>
        {part}
      </span>
    ),
  );
}

// ── Log row ────────────────────────────────────────────────────────────

function LogRow({
  log,
  expanded,
  isNew,
  isFocused,
  isBookmarked,
  onToggleBookmark,
  onToggleExpand,
  onContextMenu,
  onCopyForAgent,
}: {
  log: LogLine;
  expanded: boolean;
  isNew: boolean;
  isFocused: boolean;
  isBookmarked: boolean;
  onToggleBookmark: () => void;
  onToggleExpand: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onCopyForAgent: () => void;
}) {
  const level = log.level as Level | null;
  const parsed = log.parsed;

  const json = useMemo(() => {
    if (!log.isJson) return null;
    try {
      const obj = JSON.parse(log.line);
      return {
        preview: String(obj.message || obj.msg || obj.error || log.line),
        pretty: JSON.stringify(obj, null, 2),
      };
    } catch {
      return null;
    }
  }, [log.isJson, log.line]);

  const message = useMemo(
    () => highlightLine(json?.preview ?? parsed?.message ?? log.line),
    [json, parsed, log.line],
  );

  const isError = level === "ERROR" || level === "FATAL";
  const chip = level ? LEVEL_CHIP[level] : undefined;
  // There is something to open only when the row leaves part of the line out.
  const canExpand = json !== null || (parsed != null && parsed.message !== log.line);

  return (
    <div className="page-resource-logs__row group border-b border-border/30" onContextMenu={onContextMenu}>
      <div
        className={`page-resource-logs__row-main flex items-start gap-2 leading-relaxed pr-3 py-1 hover:bg-foreground/[0.03] ${
          isError ? "bg-red-500/[0.04]" : ""
        } ${isNew ? "bg-primary/[0.06]" : ""} ${isFocused ? "ring-2 ring-inset ring-primary" : ""}`}
      >
        {/* Level indicator bar */}
        <div className="page-resource-logs__level-bar w-[3px] shrink-0 self-stretch">
          {level && level !== "INFO" && (
            <div className={`page-resource-logs__level-bar-fill w-full h-full ${LEVEL_COLORS[level]} rounded-full`} />
          )}
        </div>

        <span className="page-resource-logs__bookmark-slot -mr-1 w-4 shrink-0">
          <button
            type="button"
            onClick={onToggleBookmark}
            title={isBookmarked ? "Remove bookmark" : "Bookmark this line"}
            aria-label={isBookmarked ? "Remove bookmark" : "Bookmark this line"}
            aria-pressed={isBookmarked}
            className={`page-resource-logs__bookmark inline-flex cursor-pointer items-center align-middle ${
              isBookmarked ? "text-primary" : "invisible opacity-70 hover:opacity-100 group-hover:visible"
            }`}
          >
            <BookmarkIcon size={13} className={isBookmarked ? "fill-current" : ""} />
          </button>
        </span>

        {/* Line number */}
        <span className="page-resource-logs__line-num shrink-0 w-10 text-right opacity-70 select-none tabular-nums text-sm">
          {log.lineNumber}
        </span>

        <span className="page-resource-logs__expand-slot shrink-0 w-4">
          {canExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              className="page-resource-logs__expand-btn inline-flex items-center align-middle opacity-70 hover:opacity-100 cursor-pointer"
              aria-label={expanded ? "Hide details" : "Show details"}
              aria-expanded={expanded}
            >
              {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          )}
        </span>

        {/* Timestamp */}
        {log.timestamp != null && (
          <span className="page-resource-logs__timestamp shrink-0 whitespace-nowrap opacity-70 tabular-nums">
            {formatLogTime(log.timestamp)}
          </span>
        )}

        {/* Message */}
        <span className="page-resource-logs__message flex-1 min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {chip && (
            <span className={`page-resource-logs__level-chip inline-block rounded px-1.5 mr-1.5 font-medium ${chip}`}>
              {LEVEL_LABEL[level!]}
            </span>
          )}
          {log.sourceLabel && (
            <span className="page-resource-logs__source-chip inline-block max-w-full truncate rounded border border-border align-bottom px-1.5 mr-1.5">
              {log.sourceLabel}
            </span>
          )}
          {parsed?.tags.map((tag, i) => (
            <span key={i} className="page-resource-logs__tag inline-block rounded bg-foreground/[0.07] px-1.5 mr-1.5">
              {tag}
            </span>
          ))}
          {message}
        </span>
      </div>

      {expanded && canExpand && (
        <div className="page-resource-logs__details ml-[100px] mr-3 mb-1.5 rounded-md bg-muted/40 border border-border/40 p-3 space-y-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {parsed != null && parsed.details.length > 0 && (
            <dl className="page-resource-logs__details-list grid grid-cols-[auto_1fr] gap-x-3">
              {parsed.details.map(([name, value]) => (
                <div key={name} className="contents">
                  <dt className="opacity-70">{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="page-resource-logs__details-raw opacity-80">{json?.pretty ?? log.line}</div>
          <Button variant="outline" size="sm" onClick={onCopyForAgent} className="page-resource-logs__copy-for-agent">
            <Bot size={13} />
            Copy for agent
          </Button>
        </div>
      )}
    </div>
  );
}

// ── Level toggle button ────────────────────────────────────────────────

function LevelToggle({
  level,
  active,
  count,
  onToggle,
}: {
  level: Level;
  active: boolean;
  count: number;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={active ? `Hide ${LEVEL_LABEL[level]}` : `Show ${LEVEL_LABEL[level]}`}
      aria-label={`${LEVEL_LABEL[level]}, ${count} lines`}
      aria-pressed={active}
      className={`page-resource-logs__level-toggle inline-flex shrink-0 items-center gap-1.5 h-6 px-1.5 rounded-md cursor-pointer select-none hover:bg-foreground/[0.06] ${
        active ? "" : "opacity-70"
      }`}
    >
      <span
        className={`page-resource-logs__level-dot w-2 h-2 shrink-0 rounded-full ${
          active ? LEVEL_COLORS[level] : "border border-current"
        }`}
      />
      <span className={`page-resource-logs__level-name hidden @3xl:inline ${active ? "" : "line-through"}`}>
        {LEVEL_LABEL[level]}
      </span>
      <span className="page-resource-logs__level-count tabular-nums opacity-70">{count.toLocaleString()}</span>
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
        <label className="page-resource-logs__filter-label block opacity-80 font-medium">Time of day</label>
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
        <label className="page-resource-logs__filter-label block opacity-80 font-medium">Hide lines matching</label>
        <Input
          size="sm"
          value={excludePattern}
          onChange={(e) => onExcludePatternChange(e.target.value)}
          placeholder="Text or regular expression"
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

// ── Row of the page's own sidebar ──────────────────────────────────────

function SidebarRow({
  label,
  icon: Icon,
  active = false,
  removeLabel,
  onSelect,
  onRemove,
}: {
  label: string;
  icon: typeof Search;
  active?: boolean;
  removeLabel: string;
  onSelect: () => void;
  onRemove: () => void;
}) {
  return (
    <div className={`page-resource-logs__sidebar-row group flex w-full items-center gap-1.5 px-2 py-1 ${active ? "bg-accent/60" : "hover:bg-accent/30"}`}>
      <button type="button" onClick={onSelect} className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5">
        <Icon size={12} className="shrink-0 opacity-70" />
        <span className="truncate">{label}</span>
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={removeLabel}
        className="invisible shrink-0 cursor-pointer rounded p-0.5 opacity-70 hover:opacity-100 group-hover:visible"
      >
        <X size={11} />
      </button>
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

  const [view, setView] = useAtom(viewAtom);
  const [closedSections, setClosedSections] = useAtom(closedSectionsAtom);
  const [bookmarks, setBookmarks] = useAtom(bookmarksAtom);
  const [searches, setSearches] = useState<SavedSearch[]>([]);
  /** The name dialog: for the conditions in use, or for a saved search. */
  const [naming, setNaming] = useState<{ rename?: SavedSearch } | null>(null);
  // What the person is looking into right now; not kept when the page or the log changes.
  const [timeRange, setTimeRange] = useState<TimeRange | null>(null);
  const [openGroup, setOpenGroup] = useState<LogGroup | null>(null);
  const [focusedLine, setFocusedLine] = useState<number | null>(null);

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
  const bufferRef = useRef<RawLogLine[]>([]);
  /** The last time seen in each open log. */
  const placesRef = useRef(new Map<string, number>());
  /** Core has sent what the logs held when they were opened; the page may still be reading it. */
  const allSentRef = useRef(false);
  /** Settles when the log that was open before is closed (a host with one stream). */
  const closingRef = useRef<Promise<void>>(Promise.resolve());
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

  // Several logs in one order of time. WordPress logs are read another way and are not part of it.
  const canStream = ctx.sdk.logFiles?.capabilities?.streams === true;
  const streamable = useMemo(() => entries.filter((e) => e.source !== "wordpress"), [entries]);
  const canShowAll = canStream && streamable.length > 1;
  const showAll = canShowAll && activeEntryId === ALL_LOGS_ID;
  // Adding or removing another log must not open the shown one again.
  const shownTogether = showAll ? streamable : null;
  const followed = useMemo(
    () => shownTogether ?? (activeEntry && activeEntry.source !== "wordpress" ? [activeEntry] : []),
    [shownTogether, activeEntry],
  );

  // ── New errors ──────────────────────────────────────────────────────

  const errorAlerts = useErrorAlerts(ctx, resourceId, entries);
  const { alerts, onLines: alertLines, onInitialDone: alertInitialDone } = errorAlerts;
  // Logs that are not shown are read beside the one that is; an older host reads only one at a time.
  const readBeside = useMemo(
    () => (canStream ? streamable.filter((e) => alerts[e.id] && !followed.includes(e)) : []),
    [canStream, streamable, alerts, followed],
  );
  useKeepPage(ctx, readBeside.length > 0 || followed.some((e) => alerts[e.id]));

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
    const waiting = trimWaiting(bufferRef.current, MAX_LINES);
    if (waiting.length === 0) {
      if (allSentRef.current && !initialDoneRef.current) {
        initialDoneRef.current = true;
        setInitialDone(true);
        // Set threshold so only lines after initial load are "new"
        setNewLineThreshold(Date.now());
        for (const entry of followed) alertInitialDone(entry.id);
      }
      return;
    }
    const arrived = initialDoneRef.current ? Date.now() : null;
    const until = performance.now() + READ_BUDGET_MS;
    const batch: LogLine[] = [];
    while (batch.length < waiting.length && (batch.length % 64 !== 0 || performance.now() < until)) {
      batch.push(readLine(waiting[batch.length]!, placesRef.current, arrived));
    }
    bufferRef.current = waiting.slice(batch.length);

    setLines((prev) => addLines(prev, batch, MAX_LINES, showAll));
    for (const entry of followed) {
      alertLines(entry.id, showAll ? batch.filter((l) => l.sourceId === entry.id) : batch, arrived === null);
    }

    // Mark new lines for highlight
    setNewLineThreshold(Date.now());
  }, [showAll, followed, alertLines, alertInitialDone]);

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
          setSearches(readSearches(config.searches));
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

  // The open log is gone, or "All logs" is no longer possible: open the first one.
  useEffect(() => {
    if (loadingEntries || showAll || activeEntry || entries.length === 0) return;
    setLines([]);
    setActiveEntryId(entries[0]!.id);
  }, [loadingEntries, showAll, activeEntry, entries, setActiveEntryId]);

  // ── Entry select handler ────────────────────────────────────────────

  const handleEntrySelect = useCallback((id: string) => {
    // Re-selecting the open source keeps its lines: the stream would not restart.
    if (id === activeEntryId) return;
    setActiveEntryId(id);
    setLines([]);
    setExpandedLines(new Set());
    setInitialDone(false);
    initialDoneRef.current = false;
    // Until the new log is opened the timer still runs for the old one, which was read to its end.
    allSentRef.current = false;
    setTailing(true);
    setNewLineThreshold(0);
  }, [activeEntryId]);

  // ── Remove entry handler ────────────────────────────────────────────

  const handleRemoveEntry = useCallback(async (entryId: string) => {
    const currentEntries = entriesRef.current;
    const entry = currentEntries.find((e) => e.id === entryId);
    if (!entry) return;

    const updated = currentEntries.filter((e) => e.id !== entryId);
    try {
      await updateConfig(ctx, resourceId, () => ({ entries: updated }));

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

      errorAlerts.turnOff(entryId);
      setBookmarks((prev) => prev.filter((b) => b.entryId !== entryId));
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
  }, [ctx, resourceId, errorAlerts, setBookmarks]);

  // ── Saved searches ──────────────────────────────────────────────────

  const toast = useToast();
  const conditions = useMemo<SearchConditions>(
    () => ({ search, levels: enabledLevelsList as Level[], from: timestampFrom, to: timestampTo, exclude: excludePattern }),
    [search, enabledLevelsList, timestampFrom, timestampTo, excludePattern],
  );
  const activeSearch = useMemo(() => searches.find((s) => sameConditions(s, conditions)) ?? null, [searches, conditions]);

  const applyConditions = useCallback((next: SearchConditions) => {
    setSearch(next.search);
    setEnabledLevelsList([...next.levels]);
    setTimestampFrom(next.from);
    setTimestampTo(next.to);
    setExcludePattern(next.exclude);
  }, [setSearch, setEnabledLevelsList, setTimestampFrom, setTimestampTo, setExcludePattern]);

  const changeSearches = useCallback(async (change: (list: SavedSearch[]) => SavedSearch[]) => {
    setSearches(change);
    try {
      // Changed as stored now: another window or device may have saved one meanwhile.
      await updateConfig(ctx, resourceId, (config) => ({ searches: change(readSearches(config.searches)) }));
    } catch (err) {
      toast({ title: "Could not save the search", message: String(err), severity: "error" });
      loadEntries();
    }
  }, [ctx, resourceId, toast, loadEntries]);

  // ── Bookmarks ───────────────────────────────────────────────────────

  const keyOfLine = useCallback(
    (log: LogLine) => bookmarkKey(log, entriesRef.current.find((e) => e.id === log.sourceId)?.source ?? "local"),
    [],
  );
  const bookmarkedKeys = useMemo(() => new Set(bookmarks.map((b) => b.key)), [bookmarks]);
  const removeBookmark = useCallback(
    (key: string) => setBookmarks((prev) => prev.filter((b) => b.key !== key)),
    [setBookmarks],
  );
  const toggleBookmark = useCallback((log: LogLine) => {
    const key = keyOfLine(log);
    const source = entriesRef.current.find((e) => e.id === log.sourceId)?.source ?? "local";
    setBookmarks((prev) =>
      prev.some((b) => b.key === key) ? prev.filter((b) => b.key !== key) : [makeBookmark(log, source), ...prev].slice(0, MAX_BOOKMARKS),
    );
  }, [keyOfLine, setBookmarks]);

  /** The bookmark being opened; its log may still have to be read. */
  const [seeking, setSeeking] = useState<Bookmark | null>(null);

  /** Leaves everything that could keep a line of this log from being shown. */
  const openLog = useCallback((entryId: string, nextView: "lines" | "groups") => {
    if (!showAll || !streamable.some((e) => e.id === entryId)) handleEntrySelect(entryId);
    applyConditions(NO_CONDITIONS);
    setTimeRange(null);
    setOpenGroup(null);
    setView(nextView);
    setTailing(nextView === "groups");
  }, [showAll, streamable, handleEntrySelect, applyConditions, setView, setTailing]);

  const openBookmark = useCallback((key: string) => {
    const bookmark = bookmarks.find((b) => b.key === key);
    if (!bookmark) return;
    openLog(bookmark.entryId, "lines");
    setSeeking(bookmark);
  }, [bookmarks, openLog]);

  // ── New errors: turning on and off, and the link of a notification ──

  const toggleWatched = useCallback(async (entryId: string) => {
    if (alerts[entryId]) {
      errorAlerts.turnOff(entryId);
      return;
    }
    try {
      await errorAlerts.turnOn(entryId, () => linesRef.current, () => initialDoneRef.current);
    } catch (err) {
      toast({
        title: "Notifications are off for Logs",
        message: `Allow notifications in the permissions of Logs, then try again. (${err instanceof Error ? err.message : String(err)})`,
        severity: "error",
      });
    }
  }, [alerts, errorAlerts, toast]);

  useLinkedLog(ctx, resourceId, !loadingEntries, (entryId) => {
    if (entries.some((e) => e.id === entryId)) openLog(entryId, "groups");
  });

  // ── Sources in the host's left sidebar ──────────────────────────────

  const watched = useMemo(
    () => Object.fromEntries(Object.entries(alerts).map(([id, log]) => [id, unseenCount(log)])),
    [alerts],
  );

  const sidebarModel = useMemo(
    () =>
      resourceId
        ? buildLogsSidebarModel({ entries, loading: loadingEntries, activeEntryId, isWordPress, allLogs: canShowAll,
            watched, searches, activeSearchId: activeSearch?.id ?? null, bookmarks, closedSections })
        : null,
    [resourceId, entries, loadingEntries, activeEntryId, isWordPress, canShowAll, watched, searches, activeSearch, bookmarks, closedSections],
  );

  const sidebarHandlers: LogsSidebarHandlers = {
    select: handleEntrySelect,
    add: () => setShowAddModal(true),
    remove: (id) => void handleRemoveEntry(id),
    isWatched: (id) => (streamable.some((e) => e.id === id) ? Boolean(alerts[id]) : null),
    toggleWatched: (id) => void toggleWatched(id),
    // The one in use, chosen again, shows everything.
    applySearch: (id) => applyConditions(id === activeSearch?.id ? NO_CONDITIONS : searches.find((s) => s.id === id) ?? NO_CONDITIONS),
    updateSearch: (id) =>
      hasConditions(conditions) && !activeSearch
        ? () => void changeSearches((list) => list.map((s) => (s.id === id ? { ...s, ...conditions } : s)))
        : null,
    renameSearch: (id) => setNaming({ rename: searches.find((s) => s.id === id) }),
    removeSearch: (id) => void changeSearches((list) => list.filter((s) => s.id !== id)),
    openBookmark,
    copyBookmark: (key) => {
      const bookmark = bookmarks.find((b) => b.key === key);
      if (bookmark) void navigator.clipboard.writeText(bookmark.line);
    },
    removeBookmark,
    toggleSection: (id, closed) => setClosedSections((prev) => [...prev.filter((s) => s !== id), ...(closed ? [id] : [])]),
  };

  const { hostSidebar } = useSidebarHost({
    ctx,
    model: sidebarModel,
    onAction: (action, host) => dispatchLogsSidebarAction(action, sidebarHandlers, host),
  });

  // ── Start/stop log stream + listeners (local + API only) ─────────────

  useEffect(() => {
    const logFiles = ctx.sdk.logFiles;
    if (!resourceId || followed.length === 0 || !logFiles) return;

    let cancelled = false;
    bufferRef.current = [];
    placesRef.current = new Map();
    initialDoneRef.current = false;
    allSentRef.current = false;
    // The log is read from its start again.
    setLines([]);

    const allSent = () => {
      if (!cancelled) allSentRef.current = true;
    };
    let waitingFor = followed.length;
    let initialTimer: ReturnType<typeof setTimeout> | null = null;
    const stops: Array<() => void> = [];
    let ended = false;
    const end = () => {
      ended = true;
      for (const stop of stops) stop();
    };
    // A host with one stream sends a log to its end even when another was asked for, and its lines do
    // not say which log they are from: the next one is opened when the last has been sent and closed.
    const before = canStream ? Promise.resolve() : closingRef.current;
    let asked = false;
    let sent = () => {};
    const wholeLog = new Promise<void>((resolve) => { sent = resolve; });

    for (const entry of followed) {
      const once = !canStream && entry.source === "local" ? createLineGate() : null;
      const from = showAll ? { sourceId: entry.id, sourceLabel: entry.label } : { sourceId: entry.id };
      // Core's log stream for this Resource (ctx.sdk.logFiles, scope logs:read).
      const open = () =>
        logFiles.follow(
          streamSource(entry, canStream),
          (payload) => {
            if (cancelled) return;
            for (const line of (Array.isArray(payload) ? payload : [payload]) as RawLogLine[]) {
              if (!once || once(line)) bufferRef.current.push({ ...line, ...from });
            }
          },
          () => {
            sent();
            waitingFor -= 1;
            if (waitingFor === 0) allSent();
            // A log that cannot be read never reports; the others do not wait for it.
            else initialTimer ??= setTimeout(allSent, 1500);
          },
        );
      before
        .then(async () => {
          if (cancelled) return;
          asked = true;
          const stop = await open();
          if (ended) stop();
          else stops.push(stop);
          if (!cancelled) setConnected(true);
        })
        .catch((err) => {
          sent();
          console.error("[logs] Failed to start stream:", err);
        });
    }

    flushTimerRef.current = setInterval(flushBuffer, FLUSH_INTERVAL_MS);

    return () => {
      cancelled = true;
      if (initialTimer) clearTimeout(initialTimer);
      if (flushTimerRef.current) {
        clearInterval(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      bufferRef.current = [];
      if (canStream) end();
      else {
        closingRef.current = (async () => {
          await before;
          if (!asked) return;
          await Promise.race([wholeLog, new Promise((resolve) => setTimeout(resolve, CLOSE_WAIT_MS))]);
          end();
          await logFiles.stop().catch(() => {});
        })();
      }
      setConnected(false);
      setInitialDone(false);
      initialDoneRef.current = false;
      allSentRef.current = false;
    };
  }, [ctx, resourceId, followed, showAll, canStream, flushBuffer]);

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
    setLines([]);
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
          const parsed = newRaw.map((line, i) => ({ ...parsePhpLogLine(line, lastLineCount + i + 1), sourceId: activeEntry.id }));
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

  const toggleExpanded = useCallback((id: number) => {
    setExpandedLines((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  // ── Copy for agent ───────────────────────────────────────────────────

  const linesRef = useRef(lines);
  linesRef.current = lines;
  const matchingRef = useRef<LogLine[]>([]);
  const contextSource = useMemo(
    () => ({ resourceId: resourceId ?? "", projectId: ctx.projectId, entries }),
    [resourceId, ctx.projectId, entries],
  );
  const copyContext = useCallback(async (context: LogContext) => {
    try {
      await copyForAgent(ctx, context);
      toast({ title: "Copied for your agent", message: "Paste it into a chat to ask for the cause.", severity: "success" });
    } catch (err) {
      toast({ title: "Could not copy", message: String(err), severity: "error" });
    }
  }, [ctx, toast]);
  const copyLine = useCallback(
    (log: LogLine) => void copyContext(lineContext(contextSource, log, linesRef.current)),
    [copyContext, contextSource],
  );
  const copyGroup = useCallback((group: LogGroup) => {
    let latest: LogLine | undefined;
    // The latest of those shown: the filters and the picked time apply.
    for (const log of matchingRef.current) if (groupKeyOf(log) === group.key) latest = log;
    if (latest) void copyContext(groupContext(contextSource, group, latest, linesRef.current));
  }, [copyContext, contextSource]);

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

    items.push(
      { label: "Copy for Agent", icon: Bot, onAction: () => copyLine(log) },
      {
        label: bookmarkedKeys.has(keyOfLine(log)) ? "Remove Bookmark" : "Bookmark",
        icon: BookmarkIcon,
        onAction: () => toggleBookmark(log),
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
  }, [setEnabledLevelsList, copyLine, bookmarkedKeys, keyOfLine, toggleBookmark]);

  // ── Filtered lines ──────────────────────────────────────────────────

  useEffect(() => {
    setTimeRange(null);
    setOpenGroup(null);
    setFocusedLine(null);
  }, [activeEntryId]);

  const matchingLines = useMemo(() => {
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

    // Time picked in the graph: lines without a time are not part of it.
    if (timeRange) {
      result = result.filter((l) => l.timestamp != null && l.timestamp >= timeRange.from && l.timestamp < timeRange.to);
    }

    return result;
  }, [lines, enabledLevels, search, timestampFrom, timestampTo, excludePattern, timeRange]);

  matchingRef.current = matchingLines;

  const openGroupKey = openGroup?.key;
  const filteredLines = useMemo(
    () => (openGroupKey ? matchingLines.filter((l) => groupKeyOf(l) === openGroupKey) : matchingLines),
    [matchingLines, openGroupKey],
  );

  const showGroups = view === "groups" && !openGroup;
  const timeline = useMemo(() => buildTimeline(filteredLines), [filteredLines]);
  const allGroups = useLogGroups(matchingLines, showGroups);
  const stateOf = useCallback(
    (group: LogGroup): KindState | undefined =>
      isErrorLevel(group.level) ? alerts[group.sourceId ?? ""]?.kinds[kindId(group.key)]?.state : undefined,
    [alerts],
  );
  // New errors first, what the person is done with after the other errors.
  const groups = useMemo(() => {
    if (!allGroups) return null;
    const place = (group: LogGroup) => {
      const state = stateOf(group);
      if (state === "new" || state === "again") return 0;
      if (state === "resolved" || state === "muted") return 2;
      return isErrorLevel(group.level) ? 1 : 3;
    };
    return allGroups.map((group) => ({ group, at: place(group) })).sort((a, b) => a.at - b.at).map(({ group }) => group);
  }, [allGroups, stateOf]);

  const kindMenu = useCallback((group: LogGroup): ContextMenuItem[] => {
    const entryId = group.sourceId ?? "";
    const log = alerts[entryId];
    if (!log || !isErrorLevel(group.level)) return [];
    const id = kindId(group.key);
    const state = stateOf(group);
    return [
      state === "resolved"
        ? { label: "Mark as Not Resolved", icon: Check, onAction: () => errorAlerts.mark(entryId, id, "known") }
        : { label: "Mark as Resolved", icon: Check, onAction: () => errorAlerts.mark(entryId, id, "resolved") },
      state === "muted"
        ? { label: "Unmute", icon: Bell, onAction: () => errorAlerts.mark(entryId, id, "known") }
        : { label: "Mute", icon: BellOff, onAction: () => errorAlerts.mark(entryId, id, "muted") },
      ...(unseenCount(log) > 0
        ? [{ label: "Mark All New Errors as Seen", onAction: () => errorAlerts.seeAll(entryId) }]
        : []),
    ];
  }, [alerts, errorAlerts, stateOf]);
  const hasErrors = useMemo(() => filteredLines.some((l) => isErrorLevel(l.level)), [filteredLines]);

  const levelCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const l of lines) if (l.level) counts[l.level] = (counts[l.level] ?? 0) + 1;
    return counts;
  }, [lines]);

  // ── Global footer ────────────────────────────────────────────────────

  const workspaces = ctx.sdk.workspaces;
  const footerLabel = showAll ? `All logs (${streamable.length})` : activeEntry ? logSourceLocation(activeEntry) : undefined;
  // A modal or embedded mount gets no host sidebar and no global footer either.
  const hostFooter = hostSidebar && typeof workspaces?.setFooter === "function";

  // Lines arrive every 100 ms; the host asks for a few updates a second at most,
  // so the newest content is sent on a trailing timer that new lines do not reset.
  const footerRef = useRef<ReturnType<typeof buildLogsFooter> | null>(null);
  const footerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    footerRef.current = buildLogsFooter({
      label: footerLabel,
      connected,
      shown: filteredLines.length,
      total: lines.length,
    });
    footerTimerRef.current ??= setTimeout(() => {
      footerTimerRef.current = null;
      void Promise.resolve(workspaces?.setFooter?.(footerRef.current)).catch(() => {});
    }, 250);
  }, [workspaces, footerLabel, connected, filteredLines.length, lines.length]);

  useEffect(() => () => {
    if (footerTimerRef.current) clearTimeout(footerTimerRef.current);
    footerTimerRef.current = null;
    void Promise.resolve(workspaces?.setFooter?.(null)).catch(() => {});
  }, [workspaces]);

  // ── Virtual scrolling ────────────────────────────────────────────────

  const virtualizer = useVirtualizer({
    count: filteredLines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 30,
    // Measured heights belong to the line, not to its place in the filtered list.
    getItemKey: useCallback((index: number) => filteredLines[index]?.id ?? index, [filteredLines]),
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

    // Only going up pauses: on its way down to the newest line the list also
    // passes places that are not the bottom while rows are being measured.
    let lastTop = el.scrollTop;
    const onScroll = () => {
      const wentUp = el.scrollTop < lastTop;
      lastTop = el.scrollTop;
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 50;
      if (wentUp && !atBottom && tailingRef.current) {
        setTailing(false);
      }
    };

    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  // A newly picked time or group is read from its first line.
  useEffect(() => {
    if (timeRange || openGroup) scrollRef.current?.scrollTo({ top: 0 });
  }, [timeRange, openGroup]);

  // ── Tail button handler ──────────────────────────────────────────────

  const handleTailToggle = useCallback(() => {
    const enabling = !tailingRef.current;
    setTailing(enabling);
    // The newest line is outside a time picked in the graph.
    if (enabling) setTimeRange(null);
    if (enabling && filteredLines.length > 0) {
      virtualizer.scrollToIndex(filteredLines.length - 1, { align: "end" });
    }
  }, [filteredLines.length, virtualizer]);

  // ── Next / previous error ────────────────────────────────────────────

  // Until the person scrolls away, the next jump goes on from the last one.
  const atFocusedRef = useRef(false);
  const leaveFocused = () => {
    atFocusedRef.current = false;
  };

  const showLine = useCallback((index: number) => {
    setTailing(false);
    setFocusedLine(filteredLines[index]!.id);
    atFocusedRef.current = true;
    // Rows on the way are measured only now and move the target, so aim until it holds.
    const aim = (tries: number) => {
      virtualizer.scrollToIndex(index, { align: "center" });
      if (tries === 0) return;
      setTimeout(() => {
        const wanted = virtualizer.getOffsetForIndex(index, "center")?.[0];
        if (wanted !== undefined && Math.abs(wanted - (virtualizer.scrollOffset ?? 0)) > 2) aim(tries - 1);
      }, 50);
    };
    aim(8);
  }, [filteredLines, setTailing, virtualizer]);

  const goToError = useCallback((step: 1 | -1) => {
    const range = virtualizer.range;
    const focused = focusedLine === null ? -1 : filteredLines.findIndex((l) => l.id === focusedLine);
    const start = atFocusedRef.current && focused >= 0
      ? focused
      : step === 1 ? (range?.startIndex ?? 0) - 1 : (range?.endIndex ?? 0) + 1;
    const index = findFrom(filteredLines.length, start, step, (i) => isErrorLevel(filteredLines[i]!.level));
    if (index >= 0) showLine(index);
  }, [filteredLines, focusedLine, showLine, virtualizer]);

  // The bookmarked line, once its log has been read.
  useEffect(() => {
    if (!seeking || !initialDone) return;
    const index = filteredLines.findIndex((l) => l.sourceId === seeking.entryId && keyOfLine(l) === seeking.key);
    setSeeking(null);
    if (index >= 0) showLine(index);
    else toast({ title: "This line is no longer in the log", message: seeking.line.slice(0, 300), severity: "info" });
  }, [seeking, initialDone, filteredLines, keyOfLine, showLine, toast]);

  useEffect(() => {
    if (showGroups || showAddModal || naming) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "KeyE" || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if ((e.target as Element | null)?.closest?.("input, textarea, [contenteditable]")) return;
      e.preventDefault();
      goToError(e.shiftKey ? -1 : 1);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [goToError, showGroups, showAddModal, naming]);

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
        {/* Left column: only where the host has no sidebar for this page (modal or embedded mount) */}
        {!hostSidebar && !sidebarCollapsed && (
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
                <>
                {canShowAll && (
                  <button
                    type="button"
                    onClick={() => handleEntrySelect(ALL_LOGS_ID)}
                    className={`page-resource-logs__entry-all flex w-full items-center gap-1.5 px-2 py-1 cursor-pointer ${
                      showAll ? "bg-accent/60" : "hover:bg-accent/30"
                    }`}
                  >
                    <Layers size={12} className="shrink-0" />
                    All logs
                  </button>
                )}
                {entries.map((entry) => {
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
                })}
                {searches.length > 0 && (
                  <>
                    <div className="page-resource-logs__sidebar-section px-2 pt-2 pb-0.5 font-medium opacity-80">Saved searches</div>
                    {searches.map((saved) => (
                      <SidebarRow
                        key={saved.id}
                        label={saved.name}
                        icon={Search}
                        active={saved.id === activeSearch?.id}
                        removeLabel={`Delete ${saved.name}`}
                        onSelect={() => sidebarHandlers.applySearch(saved.id)}
                        onRemove={() => sidebarHandlers.removeSearch(saved.id)}
                      />
                    ))}
                  </>
                )}
                {bookmarks.length > 0 && (
                  <>
                    <div className="page-resource-logs__sidebar-section px-2 pt-2 pb-0.5 font-medium opacity-80">Bookmarks</div>
                    {bookmarks.map((bookmark) => (
                      <SidebarRow
                        key={bookmark.key}
                        label={bookmark.message || bookmark.line}
                        icon={BookmarkIcon}
                        removeLabel="Remove bookmark"
                        onSelect={() => openBookmark(bookmark.key)}
                        onRemove={() => removeBookmark(bookmark.key)}
                      />
                    ))}
                  </>
                )}
                </>
              )}
            </div>

            <ResizeHandle edge="right" {...sidebarHandleProps} />
          </div>
        )}

        {/* Right column: viewer */}
        <div className="page-resource-logs__viewer flex-1 min-w-0 flex flex-col">
          {/* Toolbar */}
          <div className="page-resource-logs__toolbar-container @container relative z-20 shrink-0">
          <div
            className="page-resource-logs__toolbar flex items-center gap-1.5 pl-3 pr-2 border-b border-border/40 select-none"
            style={{ height: "var(--toolbar-height, 32px)" }}
          >
            {!hostSidebar && sidebarCollapsed && (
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
            <div className="page-resource-logs__search flex flex-1 min-w-0 items-center gap-2">
              <Search size={14} className="shrink-0 opacity-70" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && search) setSearch("");
                }}
                placeholder="Search logs"
                aria-label="Search logs"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                className="page-resource-logs__search-input min-w-0 flex-1 bg-transparent outline-none placeholder:text-foreground/70"
              />
              {filteredLines.length !== lines.length && (
                <span className="page-resource-logs__match-count shrink-0 tabular-nums opacity-70">
                  {filteredLines.length.toLocaleString()} of {lines.length.toLocaleString()}
                </span>
              )}
              {hasConditions(conditions) && !activeSearch && (
                <button
                  type="button"
                  onClick={() => setNaming({})}
                  title="Save this search"
                  aria-label="Save this search"
                  className="page-resource-logs__search-save inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 cursor-pointer hover:bg-foreground/[0.06]"
                >
                  <Star size={13} />
                  <span className="hidden @2xl:inline">Save</span>
                </button>
              )}
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="page-resource-logs__search-clear shrink-0 rounded p-0.5 cursor-pointer hover:bg-foreground/[0.06]"
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <SegmentedToggle<"lines" | "groups">
              value={openGroup ? "lines" : view}
              onChange={(next) => {
                setView(next);
                setOpenGroup(null);
              }}
              options={[
                { value: "lines", label: "Lines", title: "Every line" },
                { value: "groups", label: "Groups", title: "One row per kind of message" },
              ]}
              className="page-resource-logs__view-toggle shrink-0"
              aria-label="View"
            />

            {/* Levels in this log; a hidden level stays so it can be shown again */}
            <div className="page-resource-logs__level-filters flex shrink-0 items-center">
              {ALL_LEVELS.filter((level) => levelCounts[level] || !enabledLevels.has(level)).map((level) => (
                <LevelToggle
                  key={level}
                  level={level}
                  active={enabledLevels.has(level)}
                  count={levelCounts[level] ?? 0}
                  onToggle={() => toggleLevel(level)}
                />
              ))}
            </div>

            {hasErrors && !showGroups && (
              <div className="page-resource-logs__error-nav flex shrink-0 items-center">
                <button
                  type="button"
                  onClick={() => goToError(-1)}
                  title="Previous error (Shift+E)"
                  aria-label="Previous error"
                  className="page-resource-logs__error-previous flex h-6 items-center rounded-md px-1 cursor-pointer hover:bg-foreground/[0.06]"
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => goToError(1)}
                  title="Next error (E)"
                  aria-label="Next error"
                  className="page-resource-logs__error-next flex h-6 items-center rounded-md px-1 cursor-pointer hover:bg-foreground/[0.06]"
                >
                  <ArrowDown size={14} />
                </button>
              </div>
            )}

            {/* Advanced filter */}
            <div className="page-resource-logs__advanced-filter-wrap relative shrink-0">
              <button
                ref={advancedFilterBtnRef}
                type="button"
                onClick={() => setShowAdvancedFilter((v) => !v)}
                className={`page-resource-logs__advanced-filter-btn flex h-6 items-center px-1.5 rounded-md cursor-pointer ${
                  hasAdvancedFilter
                    ? "bg-primary/10 text-primary"
                    : "hover:bg-foreground/[0.06]"
                }`}
                title="Time and exclude filters"
                aria-label="Time and exclude filters"
              >
                <ListFilter size={14} />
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

            {/* New errors of the open log; with all logs open, each log's menu in the sidebar has it */}
            {!showAll && followed[0] && (
              <button
                type="button"
                onClick={() => void toggleWatched(followed[0]!.id)}
                title={
                  alerts[followed[0].id]
                    ? "Stop notifying me of new errors"
                    : `Notify me of new errors in this log while ${canStream ? "Logs" : "it"} is open`
                }
                aria-label="Notify me of new errors"
                aria-pressed={Boolean(alerts[followed[0].id])}
                className={`page-resource-logs__alerts-btn flex h-6 shrink-0 items-center rounded-md px-1.5 cursor-pointer ${
                  alerts[followed[0].id] ? "bg-primary/10 text-primary" : "hover:bg-foreground/[0.06]"
                }`}
              >
                <Bell size={14} className={alerts[followed[0].id] ? "fill-current" : ""} />
              </button>
            )}

            {/* One control: "Live" while following, otherwise the way back to the newest line */}
            <button
              type="button"
              onClick={handleTailToggle}
              title={tailing ? "Pause" : "Go to the newest line and follow"}
              className={`page-resource-logs__tail-btn inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 font-medium cursor-pointer ${
                tailing ? "hover:bg-foreground/[0.06]" : "bg-primary/10 text-primary hover:bg-primary/15"
              }`}
            >
              {tailing ? (
                <Circle
                  size={8}
                  className={connected ? "fill-emerald-500 text-emerald-500" : "fill-red-400 text-red-400"}
                />
              ) : (
                <ArrowDownToLine size={14} />
              )}
              {tailing ? (connected ? "Live" : "Disconnected") : "Latest"}
            </button>
          </div>
          </div>

          {timeline && (
            <LogTimeline
              slices={timeline}
              onSelect={(range) => {
                setTailing(false);
                setTimeRange(range);
              }}
            />
          )}

          {(timeRange || openGroup) && (
            <div className="page-resource-logs__scope flex shrink-0 items-center gap-2 border-b border-border/40 px-3 py-1">
              {timeRange && (
                <span className="page-resource-logs__scope-time inline-flex shrink-0 items-center gap-1 rounded-md bg-primary/10 pl-2 pr-1 tabular-nums text-primary">
                  {formatLogTime(timeRange.from)} – {formatLogTime(timeRange.to)}
                  <button
                    type="button"
                    onClick={() => setTimeRange(null)}
                    className="cursor-pointer rounded p-0.5 hover:bg-primary/15"
                    aria-label="Show all times"
                  >
                    <X size={13} />
                  </button>
                </span>
              )}
              {openGroup && (
                <span className="page-resource-logs__scope-group inline-flex min-w-0 items-center gap-1 rounded-md bg-primary/10 pl-2 pr-1 text-primary">
                  <span className="truncate"><GroupMessage parts={openGroup.parts} /></span>
                  <button
                    type="button"
                    onClick={() => setOpenGroup(null)}
                    className="shrink-0 cursor-pointer rounded p-0.5 hover:bg-primary/15"
                    aria-label="Back to all groups"
                  >
                    <X size={13} />
                  </button>
                </span>
              )}
              {openGroup && (
                <span className="page-resource-logs__scope-actions ml-auto flex shrink-0 items-center gap-1.5">
                  {kindMenu(openGroup).slice(0, 2).map((item) => (
                    <Button key={item.label} variant="outline" size="sm" onClick={item.onAction} className="page-resource-logs__kind-action">
                      {item.label}
                    </Button>
                  ))}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => copyGroup(openGroup)}
                    className="page-resource-logs__copy-for-agent"
                  >
                    <Bot size={13} />
                    Copy for agent
                  </Button>
                </span>
              )}
            </div>
          )}

          {/* The lines stay mounted under the groups, so their measured heights and place are kept. */}
          <div className="page-resource-logs__content relative flex min-h-0 flex-1 flex-col">
          {showGroups && matchingLines.length > 0 && (
            <div className="page-resource-logs__groups-scroll absolute inset-0 z-10 overflow-y-auto bg-background">
              <LogGroups
                groups={groups}
                markOf={stateOf}
                onContextMenu={(e, group) => {
                  e.preventDefault();
                  setCtxMenu({
                    x: e.clientX,
                    y: e.clientY,
                    items: [
                      { label: "Copy for Agent", icon: Bot, onAction: () => copyGroup(group) },
                      ...kindMenu(group),
                    ],
                  });
                }}
                range={timeline && { from: timeline[0]!.from, to: timeline[timeline.length - 1]!.to }}
                resourceId={resourceId}
                onOpen={(group) => {
                  setTailing(false);
                  setOpenGroup(group);
                  const entryId = group.sourceId ?? "";
                  const kind = kindId(group.key);
                  if (isUnseen(alerts[entryId]?.kinds[kind])) errorAlerts.mark(entryId, kind, "known");
                }}
              />
            </div>
          )}

          {/* Log lines */}
          <div
            ref={scrollRef}
            inert={showGroups && matchingLines.length > 0}
            onWheel={leaveFocused}
            onTouchMove={leaveFocused}
            onPointerDown={leaveFocused}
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
                      key={log.id}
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
                        expanded={expandedLines.has(log.id)}
                        isNew={isNew}
                        isFocused={log.id === focusedLine}
                        isBookmarked={bookmarkedKeys.size > 0 && bookmarkedKeys.has(keyOfLine(log))}
                        onToggleBookmark={() => toggleBookmark(log)}
                        onToggleExpand={() => toggleExpanded(log.id)}
                        onCopyForAgent={() => copyLine(log)}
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
      </div>

      {/* Status row: only where the host's global footer is not available. */}
      {!hostFooter && <div
        className="page-resource-logs__footer flex items-center justify-between gap-3 border-t border-border px-3"
        style={{ height: "var(--toolbar-height, 32px)" }}
      >
        <span className="page-resource-logs__footer-left flex items-center gap-3 truncate">
          {footerLabel && <span className="page-resource-logs__footer-label truncate">{footerLabel}</span>}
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
      </div>}

      {/* Context menu */}
      <ContextMenu state={ctxMenu} onClose={() => setCtxMenu(null)} />

      {readBeside.map((entry) => (
        <ErrorWatch key={entry.id} entry={entry} onLines={alertLines} onInitialDone={alertInitialDone} />
      ))}

      {naming && (
        <SearchNameModal
          title={naming.rename ? "Rename search" : "Save search"}
          initialName={naming.rename?.name ?? describeConditions(conditions)}
          onClose={() => setNaming(null)}
          onSave={(name) => {
            const renamed = naming.rename;
            const added: SavedSearch = { id: crypto.randomUUID(), name, ...conditions };
            void changeSearches((list) =>
              renamed ? list.map((s) => (s.id === renamed.id ? { ...s, name } : s)) : [...list, added],
            );
            setNaming(null);
          }}
        />
      )}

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
      />
    </>
  );
}
