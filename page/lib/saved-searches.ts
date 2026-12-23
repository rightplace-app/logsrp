// Search conditions kept under a name, for every log of the Resource.
import { ALL_LEVELS, type Level } from "../state/atoms.js";
import { LEVEL_LABEL } from "./log-levels.js";

export interface SearchConditions {
  search: string;
  /** The levels shown. */
  levels: Level[];
  /** Time of day, HH:MM:SS; empty for no limit. */
  from: string;
  to: string;
  exclude: string;
}

export interface SavedSearch extends SearchConditions {
  id: string;
  name: string;
}

export const NO_CONDITIONS: SearchConditions = { search: "", levels: [...ALL_LEVELS], from: "", to: "", exclude: "" };

export function sameConditions(a: SearchConditions, b: SearchConditions): boolean {
  return (
    a.search.trim() === b.search.trim() &&
    a.from.trim() === b.from.trim() &&
    a.to.trim() === b.to.trim() &&
    a.exclude.trim() === b.exclude.trim() &&
    ALL_LEVELS.every((level) => a.levels.includes(level) === b.levels.includes(level))
  );
}

export const hasConditions = (conditions: SearchConditions) => !sameConditions(conditions, NO_CONDITIONS);

/** A name to start from, such as `timeout, Error, Fatal, 09:00 to 18:00`. */
export function describeConditions({ search, levels, from, to, exclude }: SearchConditions): string {
  const parts: string[] = [];
  if (search.trim()) parts.push(search.trim());
  if (!ALL_LEVELS.every((level) => levels.includes(level))) {
    parts.push(...ALL_LEVELS.filter((level) => levels.includes(level)).map((level) => LEVEL_LABEL[level]));
  }
  if (from.trim() && to.trim()) parts.push(`${from.trim()} to ${to.trim()}`);
  else if (from.trim()) parts.push(`from ${from.trim()}`);
  else if (to.trim()) parts.push(`until ${to.trim()}`);
  if (exclude.trim()) parts.push(`without ${exclude.trim()}`);
  return parts.join(", ").slice(0, 80);
}

/** What is stored may come from another version or device: keeps only what this page can use. */
export function readSearches(value: unknown): SavedSearch[] {
  if (!Array.isArray(value)) return [];
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return value.flatMap((item: Record<string, unknown> | null) =>
    item && typeof item.id === "string" && typeof item.name === "string"
      ? [{
          id: item.id,
          name: item.name,
          search: text(item.search),
          levels: Array.isArray(item.levels) ? ALL_LEVELS.filter((l) => (item.levels as unknown[]).includes(l)) : [...ALL_LEVELS],
          from: text(item.from),
          to: text(item.to),
          exclude: text(item.exclude),
        }]
      : [],
  );
}
