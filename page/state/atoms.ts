// applets/logs/src/state/atoms.ts
//
// Module-scope jotai atoms persisted via `defineAppletState` (Pattern C).
// Per-resource doc snapshot keyed `logs:doc:<resourceId>` — keeps the
// sidebar layout, filters, tail mode, and selected entry around so the
// page reopens to the same view. Cascade-deletes with the resource.
//
// `enabledLevels` is stored as `string[]` (not `Set<Level>`) so the
// snapshot JSON-serializes cleanly; consumers derive a Set for has/size
// reads at the callsite.

import { atom } from "jotai";

export type Level = "DEBUG" | "INFO" | "WARN" | "ERROR" | "FATAL";

export const ALL_LEVELS: Level[] = ["DEBUG", "INFO", "WARN", "ERROR", "FATAL"];

// ── Layout ─────────────────────────────────────────────────────────
export const sidebarWidthAtom = atom<number>(180);
export const sidebarCollapsedAtom = atom<boolean>(false);

/** "groups" shows one row per kind of message. */
export const viewAtom = atom<"lines" | "groups">("lines");

// ── Filters / search ──────────────────────────────────────────────
export const searchAtom = atom<string>("");
export const enabledLevelsAtom = atom<Level[]>([...ALL_LEVELS]);
export const showAdvancedFilterAtom = atom<boolean>(false);
export const timestampFromAtom = atom<string>("");
export const timestampToAtom = atom<string>("");
export const excludePatternAtom = atom<string>("");

// ── Tail + selection ──────────────────────────────────────────────
export const tailingAtom = atom<boolean>(true);
export const activeEntryIdAtom = atom<string | null>(null);
