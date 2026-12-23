// applets/logs/src/state/use-logs-applet-state.ts
//
// Per-resource defineAppletState slot — keyed `logs:doc:<resourceId>`.
// Cascade-deletes with the resource. Uses `flush()` on cleanup so
// StrictMode dev double-invoke can't permanently kill the persister.

import { useEffect, useRef, useState } from "react";
import {
  createAppletStore,
  createCtxStorage,
  defineAppletState,
  type AppletCtx,
  type AppletStateApi,
} from "@rightplace/applet-sdk/v2";

import {
  sidebarWidthAtom,
  sidebarCollapsedAtom,
  closedSectionsAtom,
  bookmarksAtom,
  alertsAtom,
  viewAtom,
  searchAtom,
  enabledLevelsAtom,
  showAdvancedFilterAtom,
  timestampFromAtom,
  timestampToAtom,
  excludePatternAtom,
  tailingAtom,
  activeEntryIdAtom,
} from "./atoms.js";

export interface UseLogsAppletStateResult {
  state: AppletStateApi;
  /** False until the first `hydrate()` ends. */
  hydrated: boolean;
}

export function useLogsAppletState(
  ctx: AppletCtx,
  /** `logs:doc:<resourceId>` */
  key: string,
): UseLogsAppletStateResult {
  const stateRef = useRef<AppletStateApi | null>(null);
  if (stateRef.current == null) {
    const store = ctx.appletStore ?? createAppletStore();
    stateRef.current = defineAppletState({
      store,
      storage: createCtxStorage(ctx, { resourceId: ctx.resourceId ?? "" }),
      key,
      atoms: {
        sidebarWidth: sidebarWidthAtom,
        sidebarCollapsed: sidebarCollapsedAtom,
        closedSections: closedSectionsAtom,
        bookmarks: bookmarksAtom,
        alerts: alertsAtom,
        view: viewAtom,
        search: searchAtom,
        enabledLevels: enabledLevelsAtom,
        showAdvancedFilter: showAdvancedFilterAtom,
        timestampFrom: timestampFromAtom,
        timestampTo: timestampToAtom,
        excludePattern: excludePatternAtom,
        tailing: tailingAtom,
        activeEntryId: activeEntryIdAtom,
      },
      debounceMs: 5000,
    });
  }
  const state = stateRef.current;
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    state.hydrate().catch(() => {}).then(() => { if (!cancelled) setHydrated(true); });
    return () => {
      cancelled = true;
      // Cleanup may run for StrictMode dev double-invoke (not a real
      // unmount). `flush()` is safe; `dispose()` would kill the persister
      // permanently and break persistence after first remount.
      void state.flush();
    };
  }, [state]);

  return { state, hydrated };
}
