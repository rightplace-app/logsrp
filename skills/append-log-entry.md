# Append Log Entry

Add a new entry to a logs resource — pointing the resource at a local log file, an HTTP/API endpoint, or a remote WordPress error log via the wired plugin.

## When to use this skill

- The user asks to "watch a new log", "tail an additional file", "add a WordPress log to this resource".
- A diagnosis flow has already located a candidate log file path that should now be persisted.

## Steps

1. **Discover candidates (optional).** Call `@rightplace/logs.discoverSources` with `{}`. It returns a grouped list of detected files (`label`, `paths[]`). Use this when the user says "find logs on this machine".
2. **Pick the source kind.** Local file path, HTTP/API URL, or WordPress (requires a wired wp resource id).
3. **Build the entry record.** Each entry needs an `id` (UUID), `label` (display string), and `source` (`local | api | wordpress`). Local entries carry `filePath`; API entries carry `url` + optional auth fields; WordPress entries carry `wpResourceId` + `wpLogPath` + `pollIntervalSec`.
4. **Persist.** parse `configJson` for `entries[]`, append the new entry, then call the host's standard `cmd_update_resource` with the merged JSON. (The applet panel UI does this end-to-end via `AddLogEntryModal`; agents typically delegate to that flow.)
5. **For WordPress entries**, use `wp.coreApi { resourceId: wpResourceId, func: "detectLogPath", params: {} }` to surface candidate paths the plugin can see (PHP error_log, Apache, etc.) before writing.

## Constraints

- Do NOT store credentials in `configJson`. API entries with auth must persist the secret via the host's `cmd_store_db_credential` keyed by `logs:<resourceId>:<entryId>` — the panel UI handles this.
- WordPress entries need a WP resource that lives in the SAME project as the logs resource — the picker is project-scoped.
- Adding entries does not start streaming. The panel UI starts `cmd_start_log_stream` when the entry is selected.
