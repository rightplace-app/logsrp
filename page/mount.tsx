import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConfirmProvider, ToastProvider } from "@rightplace/ui";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import App from "./App";
import WidgetPanel from "./components/WidgetPanel.js";
import { setViewStateBackend } from "./compat/useViewState.js";
import { TabParamsProvider } from "./compat/useTabParams.js";
import { AppletCtxProvider } from "./compat/appletCtx.js";

const APPLET_ID = "@rightplace/logs";

export interface MountReturn {
  unmount: () => void;
}

interface MountCtxLike extends AppletCtx {
  tabPath?: string;
}

interface ViewStateApi {
  get?(key: string): Promise<unknown>;
  set?(key: string, value: unknown): Promise<void>;
}

export function mount(container: HTMLElement, ctx: MountCtxLike): MountReturn {
  // Host-managed tabs — render nothing; the host's own section handles it.
  if (ctx.tabPath === "settings" || ctx.tabPath === "agent" || ctx.tabPath === "automate") {
    return { unmount: () => {} };
  }

  // The side panel: this page mounted again with tabPath "panel/logs-widget" (all-Applets plan T1).
  if (ctx.tabPath === "panel/logs-widget") {
    const panelRoot: Root = createRoot(container);
    panelRoot.render(createElement(WidgetPanel));
    return { unmount: () => panelRoot.unmount() };
  }

  const onUnhandled = (e: PromiseRejectionEvent) => {
    const r = e.reason;
    if (r instanceof Error) {
      console.error(`[${APPLET_ID}] unhandled rejection:`, r.message, r.stack);
    } else {
      console.error(`[${APPLET_ID}] unhandled rejection (non-Error):`, r);
    }
  };
  window.addEventListener("unhandledrejection", onUnhandled);

  const vs = (ctx.sdk as unknown as { viewState?: ViewStateApi } | undefined)?.viewState;
  const disposeViewState =
    vs && typeof vs.get === "function" && typeof vs.set === "function"
      ? setViewStateBackend({
          get: (key) => vs.get!(key),
          set: (key, value) => vs.set!(key, value),
        })
      : () => {};

  const tabParams: Record<string, string> = {};
  if (ctx.resourceId) tabParams.resourceId = ctx.resourceId;

  const root: Root = createRoot(container);
  root.render(
    createElement(
      ConfirmProvider,
      null,
      createElement(
        ToastProvider,
        null,
        createElement(
          AppletCtxProvider,
          { value: ctx },
          createElement(
            TabParamsProvider,
            { value: tabParams },
            createElement(App, { ctx }),
          ),
        ),
      ),
    ),
  );

  return {
    unmount: () => {
      window.removeEventListener("unhandledrejection", onUnhandled);
      disposeViewState();
      root.unmount();
    },
  };
}
