// A Logs Resource's own data (`configJson`): the logs it shows and its saved searches.
import type { AppletCtx } from "@rightplace/applet-sdk/v2";

import type { LogEntry } from "../AddLogEntryModal";
import type { SavedSearch } from "./saved-searches.js";

export interface LogsConfig {
  entries?: LogEntry[];
  searches?: SavedSearch[];
  [key: string]: unknown;
}

/** Changes the parts `change` returns and keeps the rest as it is stored now. */
export async function updateConfig(
  ctx: AppletCtx,
  resourceId: string,
  change: (config: LogsConfig) => Partial<LogsConfig>,
): Promise<void> {
  const resource = (await ctx.sdk.resources!.get(resourceId)) as { configJson?: string } | null;
  const config = JSON.parse(resource?.configJson || "{}") as LogsConfig;
  await ctx.sdk.resources!.update(resourceId, { configJson: JSON.stringify({ ...config, ...change(config) }) });
}
