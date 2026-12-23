import { describe, expect, it, vi } from "vitest";
import { ALL_LOGS_ID, buildLogsSidebarModel, dispatchLogsSidebarAction } from "./logs-host-sidebar.js";

const entries = [
  { id: "a", label: "app.log", source: "local" as const },
  { id: "b", label: "api.example.com", source: "api" as const },
  { id: "c", label: "debug.log", source: "wordpress" as const },
];

const handlers = () => ({
  select: vi.fn(), add: vi.fn(), remove: vi.fn(),
  isWatched: vi.fn((): boolean | null => null), toggleWatched: vi.fn(),
  applySearch: vi.fn(), updateSearch: vi.fn((): (() => void) | null => null), renameSearch: vi.fn(), removeSearch: vi.fn(),
  openBookmark: vi.fn(), copyBookmark: vi.fn(), removeBookmark: vi.fn(), toggleSection: vi.fn(),
});
const host = () => ({ presentMenu: vi.fn() });

describe("buildLogsSidebarModel", () => {
  it("lists the sources with their icon, the selected row and a remove action", () => {
    const model = buildLogsSidebarModel({ entries, loading: false, activeEntryId: "b", isWordPress: false });
    expect(model.toolbar?.items).toEqual([{ type: "button", id: "add", icon: "Plus", label: "Add log entry" }]);
    const block = model.body[0]!;
    expect(block.type).toBe("list");
    if (block.type !== "list") return;
    expect(block.selected).toEqual(["b"]);
    expect(block.items.map((i) => [i.id, i.label, i.icon])).toEqual([
      ["a", "app.log", "ScrollText"],
      ["b", "api.example.com", "Globe"],
      ["c", "debug.log", "Unplug"],
    ]);
    expect(block.items[0]!.actions).toEqual([{ id: "remove", icon: "X", label: "Remove app.log" }]);
  });

  it("shows loading, then an empty block with an add action", () => {
    const loading = buildLogsSidebarModel({ entries: [], loading: true, activeEntryId: null, isWordPress: false });
    expect(loading.body).toEqual([{ type: "empty", id: "loading", text: "Loading..." }]);
    const empty = buildLogsSidebarModel({ entries: [], loading: false, activeEntryId: null, isWordPress: true });
    expect(empty.body).toEqual([{
      type: "empty",
      id: "noSources",
      text: "No log sources. Add a PHP error log from this WordPress site to start monitoring.",
      action: { id: "add", label: "Add Log" },
    }]);
  });
});

describe("saved searches, bookmarks and watched logs", () => {
  const base = { entries, loading: false, activeEntryId: "a", isWordPress: false };

  it("adds a section only when it has something in it", () => {
    expect(buildLogsSidebarModel({ ...base, searches: [], bookmarks: [] }).body).toHaveLength(1);
    const { body } = buildLogsSidebarModel({
      ...base,
      searches: [{ id: "s1", name: "Timeouts" }],
      activeSearchId: "s1",
      bookmarks: [{ key: "k", entryId: "a", message: "Out of memory", line: "x", timestamp: null, level: "FATAL" }],
      closedSections: ["bookmarksSection"],
    });
    expect(body[1]).toMatchObject({ label: "Saved searches", collapsed: false, content: { selected: ["s1"], items: [{ id: "s1", label: "Timeouts" }] } });
    expect(body[2]).toMatchObject({ label: "Bookmarks", collapsed: true, content: { items: [{ id: "k", label: "Out of memory", description: "app.log", iconTone: "red" }] } });
  });

  it("marks a watched log, with the number of new errors", () => {
    const list = buildLogsSidebarModel({ ...base, watched: { a: 2, b: 0 } }).body[0]!;
    if (list.type !== "list") throw new Error("no list");
    expect(list.items.map((i) => i.badges?.map((b) => b.text ?? b.icon))).toEqual([["2", "Bell"], ["Bell"], undefined]);
  });

  it("routes the rows of each section", () => {
    const h = handlers();
    dispatchLogsSidebarAction({ type: "select", blockId: "searches", id: "s1", ids: ["s1"], modified: false }, h, host());
    dispatchLogsSidebarAction({ type: "select", blockId: "bookmarks", id: "k", ids: ["k"], modified: false }, h, host());
    dispatchLogsSidebarAction({ type: "itemAction", blockId: "bookmarks", id: "k", actionId: "removeBookmark" }, h, host());
    dispatchLogsSidebarAction({ type: "sectionToggle", id: "searchesSection", collapsed: true }, h, host());
    expect(h.applySearch).toHaveBeenCalledWith("s1");
    expect(h.openBookmark).toHaveBeenCalledWith("k");
    expect(h.removeBookmark).toHaveBeenCalledWith("k");
    expect(h.toggleSection).toHaveBeenCalledWith("searchesSection", true);
    expect(h.select).not.toHaveBeenCalled();
  });
});

describe("dispatchLogsSidebarAction", () => {
  it("routes select, add, row remove and the empty action", () => {
    const h = handlers();
    dispatchLogsSidebarAction({ type: "select", blockId: "sources", id: "b", ids: ["b"], modified: false }, h, host());
    dispatchLogsSidebarAction({ type: "toolbar", id: "add" }, h, host());
    dispatchLogsSidebarAction({ type: "emptyAction", blockId: "noSources", id: "add" }, h, host());
    dispatchLogsSidebarAction({ type: "itemAction", blockId: "sources", id: "a", actionId: "remove" }, h, host());
    expect(h.select).toHaveBeenCalledWith("b");
    expect(h.add).toHaveBeenCalledTimes(2);
    expect(h.remove).toHaveBeenCalledWith("a");
  });

  it("offers Remove on right-click of a row, and nothing on the empty area", () => {
    const h = handlers();
    const menu = host();
    dispatchLogsSidebarAction({ type: "contextMenu", token: "t", blockId: "sources", id: null, ids: [] }, h, menu);
    expect(menu.presentMenu).not.toHaveBeenCalled();
    dispatchLogsSidebarAction({ type: "contextMenu", token: "t", blockId: "sources", id: "c", ids: ["c"] }, h, menu);
    const items = menu.presentMenu.mock.calls[0]![1];
    expect(items[0]).toMatchObject({ label: "Remove", danger: true });
    items[0].onAction();
    expect(h.remove).toHaveBeenCalledWith("c");
  });
});

describe("all logs", () => {
  it("comes first where several logs can be shown together, and cannot be removed", () => {
    const model = buildLogsSidebarModel({ entries, loading: false, activeEntryId: ALL_LOGS_ID, isWordPress: false, allLogs: true });
    const block = model.body[0]!;
    if (block.type !== "list") throw new Error("no list");
    expect(block.selected).toEqual([ALL_LOGS_ID]);
    expect(block.items[0]).toEqual({ id: ALL_LOGS_ID, label: "All logs", icon: "Layers" });
    const h = host();
    dispatchLogsSidebarAction({ type: "contextMenu", blockId: "sources", id: ALL_LOGS_ID, token: "t" } as never, handlers(), h as never);
    expect(h.presentMenu).not.toHaveBeenCalled();
  });
});
