// The "Sources" list as a host sidebar model, plus the routing of the host's
// actions back to the page's handlers. State and logic stay in LogsPage.
import type { SidebarAction, SidebarHostMenuPresenter, SidebarModel } from "@rightplace/applet-sdk/v2";

import type { LogEntry } from "../AddLogEntryModal";

/** The row that shows every log in one order of time. */
export const ALL_LOGS_ID = "all-logs";

export interface BuildLogsSidebarModelInput {
  entries: Pick<LogEntry, "id" | "label" | "source">[];
  loading: boolean;
  activeEntryId: string | null;
  isWordPress: boolean;
  /** Several logs can be shown together. */
  allLogs?: boolean;
}

export function entryIconName(source: LogEntry["source"]): "Unplug" | "Globe" | "ScrollText" {
  return source === "wordpress" ? "Unplug" : source === "api" ? "Globe" : "ScrollText";
}

export function buildLogsSidebarModel(input: BuildLogsSidebarModelInput): SidebarModel {
  const body: SidebarModel["body"] = input.loading
    ? [{ type: "empty", id: "loading", text: "Loading..." }]
    : input.entries.length === 0
      ? [{
          type: "empty",
          id: "noSources",
          text: input.isWordPress
            ? "No log sources. Add a PHP error log from this WordPress site to start monitoring."
            : "No log sources. Add a local file or API endpoint to start viewing logs.",
          action: { id: "add", label: input.isWordPress ? "Add Log" : "Add Logs" },
        }]
      : [{
          type: "list",
          id: "sources",
          selected: input.activeEntryId ? [input.activeEntryId] : [],
          items: [
            ...(input.allLogs ? [{ id: ALL_LOGS_ID, label: "All logs", icon: "Layers" }] : []),
            ...input.entries.map((entry) => ({
            id: entry.id,
            label: entry.label,
            icon: entryIconName(entry.source),
            actions: [{ id: "remove", icon: "X", label: `Remove ${entry.label}` }],
            })),
          ],
        }];
  return {
    toolbar: { items: [{ type: "button", id: "add", icon: "Plus", label: "Add log entry" }] },
    body,
  };
}

export interface LogsSidebarHandlers {
  select(id: string): void;
  add(): void;
  remove(id: string): void;
}

export function dispatchLogsSidebarAction(
  action: SidebarAction,
  handlers: LogsSidebarHandlers,
  host: SidebarHostMenuPresenter,
): void {
  switch (action.type) {
    case "select":
      if (action.blockId === "sources") handlers.select(action.id);
      return;
    case "toolbar":
    case "emptyAction":
      if (action.id === "add") handlers.add();
      return;
    case "itemAction":
      if (action.actionId === "remove") handlers.remove(action.id);
      return;
    case "contextMenu": {
      // Also the way to remove on a host that draws no row actions.
      const id = action.id;
      if (action.blockId !== "sources" || !id || id === ALL_LOGS_ID) return;
      host.presentMenu(action.token, [{ label: "Remove", danger: true, onAction: () => handlers.remove(id) }]);
      return;
    }
    default:
      return;
  }
}
