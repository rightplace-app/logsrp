// Keeps what the person was told about (`error-alerts.ts`) and tells them through RightPlace's
// Notifications list. It works while this page is alive, also behind another tab.
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useAtom } from "jotai";
import { getAppletUiState, setAppletUiState, type AppletCtx } from "@rightplace/applet-sdk/v2";

import type { LogEntry } from "../AddLogEntryModal";
import { alertsAtom } from "../state/atoms.js";
import {
  buildNotice,
  finishInitial,
  linkedLog,
  newLogAlerts,
  noticeKey,
  seeAll as seeAllOf,
  setKind,
  takeLines,
  tellIn,
  unseenCount,
  type LogAlerts,
} from "./error-alerts.js";
import { isErrorLevel } from "./log-levels.js";
import type { LogLine } from "./log-lines.js";

export function useErrorAlerts(ctx: AppletCtx, resourceId: string, entries: LogEntry[]) {
  const [alerts, setAlerts] = useAtom(alertsAtom);
  const alertsRef = useRef(alerts);
  alertsRef.current = alerts;
  /** The time of the last error read so far in a log that is being opened. */
  const lastRef = useRef(new Map<string, number>());
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const change = useCallback((entryId: string, next: (log: LogAlerts) => LogAlerts) => {
    const log = alertsRef.current[entryId];
    if (!log) return;
    const changed = next(log);
    if (changed === log) return;
    alertsRef.current = { ...alertsRef.current, [entryId]: changed };
    setAlerts(alertsRef.current);
    if (unseenCount(log) > 0 && unseenCount(changed) === 0) {
      void ctx.sdk.notifications?.resolve?.({ key: noticeKey(entryId) }).catch(() => {});
    }
  }, [ctx, setAlerts]);

  const onLines = useCallback((entryId: string, lines: LogLine[], initial: boolean) => {
    if (!alertsRef.current[entryId]) return;
    if (initial) {
      let last = lastRef.current.get(entryId) ?? 0;
      for (const line of lines) if (line.timestamp !== null && isErrorLevel(line.level)) last = Math.max(last, line.timestamp);
      lastRef.current.set(entryId, last);
    }
    change(entryId, (log) => takeLines(log, lines, initial, Date.now()));
  }, [change]);

  const onInitialDone = useCallback((entryId: string) => {
    const last = lastRef.current.get(entryId) ?? 0;
    lastRef.current.delete(entryId);
    change(entryId, (log) => finishInitial(log, last, Date.now()));
  }, [change]);

  /** `lines` are those of this log on the page; `read` says they are all it held when it was opened. */
  const turnOn = useCallback(async (entryId: string, lines: () => LogLine[], read: () => boolean) => {
    if (!ctx.sdk.notifications?.put || !ctx.sdk.notifications.list) throw new Error("This version of RightPlace has no notifications for Applets.");
    // Asks nothing of the person, and fails when notifications are not allowed for Logs.
    await ctx.sdk.notifications.list();
    lastRef.current.delete(entryId);
    alertsRef.current = { ...alertsRef.current, [entryId]: newLogAlerts() };
    setAlerts(alertsRef.current);
    onLines(entryId, lines().filter((line) => line.sourceId === entryId), true);
    if (read()) onInitialDone(entryId);
  }, [ctx, setAlerts, onLines, onInitialDone]);

  const turnOff = useCallback((entryId: string) => {
    if (!alertsRef.current[entryId]) return;
    const { [entryId]: _, ...rest } = alertsRef.current;
    alertsRef.current = rest;
    setAlerts(rest);
    void ctx.sdk.notifications?.resolve?.({ key: noticeKey(entryId) }).catch(() => {});
  }, [ctx, setAlerts]);

  const mark = useCallback(
    (entryId: string, kind: string, state: "known" | "resolved" | "muted") =>
      change(entryId, (log) => setKind(log, kind, state, Date.now())),
    [change],
  );
  const seeAll = useCallback((entryId: string) => change(entryId, (log) => seeAllOf(log, Date.now())), [change]);

  // ── Telling ──────────────────────────────────────────────────────────

  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const tell = useCallback(async (entryId: string) => {
    const log = alertsRef.current[entryId];
    const entry = entriesRef.current.find((e) => e.id === entryId);
    const built = log && entry ? buildNotice(log, entry, resourceId, Date.now()) : null;
    if (!built) return;
    // Marked first: errors that arrive while it is sent are told next time.
    change(entryId, () => built.log);
    try {
      await ctx.sdk.notifications!.put!(built.notice);
    } catch (err) {
      console.error("[logs] Failed to send a notification:", err);
      // Not told after all: tried again after the usual pause.
      change(entryId, (now) => ({
        ...now,
        kinds: Object.fromEntries(
          Object.entries(now.kinds).map(([id, kind]) => [id, kind.told && !log!.kinds[id]?.told ? { ...kind, told: false } : kind]),
        ),
      }));
    }
  }, [ctx, resourceId, change]);

  useEffect(() => {
    for (const entry of entries) {
      const log = alerts[entry.id];
      const wait = log ? tellIn(log, Date.now()) : null;
      // A waiting timer stays: more errors must not push it back.
      if (wait === null || timers.current.has(entry.id)) continue;
      timers.current.set(entry.id, setTimeout(() => {
        timers.current.delete(entry.id);
        void tell(entry.id);
      }, wait));
    }
  }, [alerts, entries, tell]);

  useEffect(() => {
    const waiting = timers.current;
    return () => {
      for (const timer of waiting.values()) clearTimeout(timer);
      waiting.clear();
    };
  }, []);

  return useMemo(
    () => ({ alerts, onLines, onInitialDone, turnOn, turnOff, mark, seeAll }),
    [alerts, onLines, onInitialDone, turnOn, turnOff, mark, seeAll],
  );
}

/** The host ends the page of a tab that was hidden for long; while a log is watched it must stay. */
export function useKeepPage(ctx: AppletCtx, keep: boolean) {
  useEffect(() => {
    if (!keep) return;
    return ctx.viewActivity?.registerExitGuard(async () => ({ safe: false, reason: "unknown" }));
  }, [ctx, keep]);
}

/** Opens the log a notification names, once per click: the tab keeps its link when the page loads again. */
export function useLinkedLog(ctx: AppletCtx, resourceId: string, ready: boolean, open: (entryId: string) => void) {
  const link = (ctx as { tabPath?: string }).tabPath ?? "";
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const entryId = linkedLog(link);
    if (!entryId || !ready) return;
    let current = true;
    const key = `logs:link:${resourceId}`;
    void getAppletUiState<string>(ctx, key, "").catch(() => "").then((opened) => {
      if (!current || opened === link) return;
      void setAppletUiState(ctx, key, link).catch(() => {});
      latest.current(entryId);
    });
    return () => {
      current = false;
    };
  }, [ctx, resourceId, link, ready]);
}
