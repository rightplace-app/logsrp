# Browse Log History

Inspect the entries inside a logs resource without streaming live tail. Use when the user wants a snapshot of "what's being watched", not the lines themselves.

## When to use this skill

- "What logs is this resource tracking?" / "List the sources here."
- Pre-action audit before removing or reconfiguring an entry.
- Composing a status summary (`rprp context resource <id>` already calls `getResourceContext` which uses this same data).

## Steps

2. **Parse entries.** Each entry has: `id`, `label`, `source` (`local | api | wordpress`), and source-specific fields (`filePath`, `url`, `wpResourceId`, `wpLogPath`, `pollIntervalSec`, `authType`, `headerName`).
3. **Group + render.** Group by `source` for readability. For local entries lead with `filePath`; for API entries lead with `url` + auth presence; for WordPress entries lead with `wpResourceId` + `wpLogPath`.
4. **Optional: probe WP paths.** For WordPress entries you can call `wp.coreApi { resourceId: wpResourceId, func: "detectLogPath", params: {} }` to confirm the plugin can still see the path. Returns `{ detected[], recommended }`.

## Constraints

- This is a metadata read — no actual log lines are returned. Live lines come from `cmd_start_log_stream` (panel-driven, not agent-callable).
- Never echo API keys or basic-auth passwords. Those live in the host vault, keyed by `logs:<resourceId>:<entryId>`, and are intentionally absent from `configJson`.
- If `configJson.entries` is missing, the resource may be in legacy single-source format (`configJson.filePath` or `configJson.url`); the panel migrates these on load — agents should treat both shapes as equivalent.
