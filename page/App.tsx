// applets/logs/src/App.tsx
//
// Applet shell — owns the `defineAppletState` slot for the logs page.
// Wraps `LogsPage` in the slot's Provider so plain jotai hooks resolve
// to the per-resource scoped store.

import type { AppletCtx } from "@rightplace/applet-sdk/v2";

import LogsPage from "./pages/LogsPage.js";
import { useLogsAppletState } from "./state/use-logs-applet-state.js";

interface Props {
  ctx: AppletCtx;
}

export default function App({ ctx }: Props) {
  const sessionId = ctx.resourceId ?? "logs";
  const { state, hydrated } = useLogsAppletState(ctx, `logs:doc:${sessionId}`);
  return (
    <state.Provider>
      {/* Without what was kept, every error in a watched log would look new. */}
      {hydrated && <LogsPage />}
    </state.Provider>
  );
}
