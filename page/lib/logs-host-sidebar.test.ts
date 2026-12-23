import { describe, expect, it, vi } from "vitest";
import { ALL_LOGS_ID, buildLogsSidebarModel, dispatchLogsSidebarAction } from "./logs-host-sidebar.js";

const entries = [
  { id: "a", label: "app.log", source: "local" as const },
  { id: "b", label: "api.example.com", source: "api" as const },
  { id: "c", label: "debug.log", source: "wordpress" as const },
];

const handlers = () => ({ select: vi.fn(), add: vi.fn(), remove: vi.fn() });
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
