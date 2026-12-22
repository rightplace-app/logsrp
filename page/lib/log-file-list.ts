// The file list of the "Add logs" dialog.
export interface DiscoveredLogSource {
  label: string;
  icon: string;
  paths: string[];
}

export interface LogFileGroup {
  label: string;
  paths: string[];
}

export function isAbsoluteLogPath(text: string): boolean {
  return /^(\/[^/]|[A-Za-z]:[\\/]|\\\\)/.test(text);
}

/** Files the person chose come first; a path is listed once and groups with no match are left out. */
export function groupLogFiles(discovered: DiscoveredLogSource[], chosen: string[], query: string): LogFileGroup[] {
  const needle = query.trim().toLowerCase();
  const seen = new Set<string>();
  return [{ label: "Chosen files", paths: chosen }, ...discovered]
    .map(({ label, paths }) => ({
      label,
      paths: paths.filter((path) => {
        if (seen.has(path)) return false;
        seen.add(path);
        return !needle || path.toLowerCase().includes(needle) || label.toLowerCase().includes(needle);
      }),
    }))
    .filter((group) => group.paths.length > 0);
}
