// The "Sources" list as a host sidebar model, plus the routing of the host's
// actions back to the page's handlers. State and logic stay in LogsPage.
import type { SidebarAction, SidebarHostMenuPresenter, SidebarItem, SidebarModel, SidebarTreeOrList } from "@rightplace/applet-sdk/v2";

import type { LogEntry } from "../AddLogEntryModal";
import type { Bookmark } from "./bookmarks.js";
import { formatLogTime } from "./log-format.js";
import { isErrorLevel } from "./log-levels.js";
import type { SavedSearch } from "./saved-searches.js";

/** The row that shows every log in one order of time. */
export const ALL_LOGS_ID = "all-logs";

export interface BuildLogsSidebarModelInput {
  entries: Pick<LogEntry, "id" | "label" | "source">[];
  loading: boolean;
  activeEntryId: string | null;
  isWordPress: boolean;
  /** Several logs can be shown together. */
  allLogs?: boolean;
  /** For each log the person is told about: how many kinds of new error they have not opened. */
  watched?: Record<string, number>;
  searches?: Pick<SavedSearch, "id" | "name">[];
  /** The saved search whose conditions are in use. */
  activeSearchId?: string | null;
  bookmarks?: Bookmark[];
  closedSections?: string[];
}

export function entryIconName(source: LogEntry["source"]): "Unplug" | "Globe" | "ScrollText" {
  return source === "wordpress" ? "Unplug" : source === "api" ? "Globe" : "ScrollText";
}

function watchBadges(unseen: number | undefined): Pick<SidebarItem, "badges"> {
  if (unseen === undefined) return {};
  return {
    badges: [
      ...(unseen > 0 ? [{ text: String(unseen), tone: "red" as const, title: unseen === 1 ? "1 new error" : `${unseen} new errors` }] : []),
      { icon: "Bell", tone: "muted" as const, title: "You are notified of new errors" },
    ],
  };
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
            ...watchBadges(input.watched?.[entry.id]),
            actions: [{ id: "remove", icon: "X", label: `Remove ${entry.label}` }],
            })),
          ],
        }];
  const section = (id: string, label: string, content: SidebarTreeOrList): SidebarModel["body"][number] => ({
    type: "section", id, label, collapsible: true, collapsed: input.closedSections?.includes(id) ?? false, content,
  });
  if (!input.loading && input.searches?.length) {
    body.push(section("searchesSection", "Saved searches", {
      type: "list",
      id: "searches",
      selected: input.activeSearchId ? [input.activeSearchId] : [],
      items: input.searches.map(({ id, name }) => ({
        id, label: name, icon: "Search", actions: [{ id: "removeSearch", icon: "X", label: `Delete ${name}` }],
      })),
    }));
  }
  if (!input.loading && input.bookmarks?.length) {
    const labels = new Map(input.entries.map((entry) => [entry.id, entry.label]));
    body.push(section("bookmarksSection", "Bookmarks", {
      type: "list",
      id: "bookmarks",
      items: input.bookmarks.map((bookmark) => ({
        id: bookmark.key,
        label: bookmark.message || bookmark.line,
        description: [bookmark.timestamp === null ? "" : formatLogTime(bookmark.timestamp), labels.get(bookmark.entryId)].filter(Boolean).join(" · "),
        icon: "Bookmark",
        ...(isErrorLevel(bookmark.level) ? { iconTone: "red" as const } : {}),
        actions: [{ id: "removeBookmark", icon: "X", label: "Remove bookmark" }],
      })),
    }));
  }
  return {
    toolbar: { items: [{ type: "button", id: "add", icon: "Plus", label: "Add log entry" }] },
    body,
  };
}

export interface LogsSidebarHandlers {
  select(id: string): void;
  add(): void;
  remove(id: string): void;
  /** Whether the person is told about this log's new errors; null where that cannot be. */
  isWatched(id: string): boolean | null;
  toggleWatched(id: string): void;
  applySearch(id: string): void;
  /** Gives the saved search the conditions in use; null when there is nothing to change. */
  updateSearch(id: string): (() => void) | null;
  renameSearch(id: string): void;
  removeSearch(id: string): void;
  openBookmark(key: string): void;
  copyBookmark(key: string): void;
  removeBookmark(key: string): void;
  toggleSection(id: string, closed: boolean): void;
}

export function dispatchLogsSidebarAction(
  action: SidebarAction,
  handlers: LogsSidebarHandlers,
  host: SidebarHostMenuPresenter,
): void {
  switch (action.type) {
    case "select":
      if (action.blockId === "sources") handlers.select(action.id);
      else if (action.blockId === "searches") handlers.applySearch(action.id);
      else if (action.blockId === "bookmarks") handlers.openBookmark(action.id);
      return;
    case "toolbar":
    case "emptyAction":
      if (action.id === "add") handlers.add();
      return;
    case "sectionToggle":
      handlers.toggleSection(action.id, action.collapsed);
      return;
    case "itemAction":
      if (action.actionId === "remove") handlers.remove(action.id);
      else if (action.actionId === "removeSearch") handlers.removeSearch(action.id);
      else if (action.actionId === "removeBookmark") handlers.removeBookmark(action.id);
      return;
    case "contextMenu": {
      // Also the way to remove on a host that draws no row actions.
      const id = action.id;
      if (!id || id === ALL_LOGS_ID) return;
      if (action.blockId === "sources") {
        const watched = handlers.isWatched(id);
        host.presentMenu(action.token, [
          ...(watched === null
            ? []
            : [
                { label: "Notify Me of New Errors", checked: watched, onAction: () => handlers.toggleWatched(id) },
                { separator: true },
              ]),
          { label: "Remove", danger: true, onAction: () => handlers.remove(id) },
        ]);
      } else if (action.blockId === "searches") {
        const update = handlers.updateSearch(id);
        host.presentMenu(action.token, [
          { label: "Rename", onAction: () => handlers.renameSearch(id) },
          { label: "Update to Current Search", disabled: !update, onAction: () => update?.() },
          { separator: true },
          { label: "Delete", danger: true, onAction: () => handlers.removeSearch(id) },
        ]);
      } else if (action.blockId === "bookmarks") {
        host.presentMenu(action.token, [
          { label: "Copy Line", onAction: () => handlers.copyBookmark(id) },
          { separator: true },
          { label: "Remove Bookmark", danger: true, onAction: () => handlers.removeBookmark(id) },
        ]);
      }
      return;
    }
    default:
      return;
  }
}
