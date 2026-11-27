import type { AppletCtx } from "@rightplace/applet-sdk/v2";

/** Invoke the signed WordPress API provider with this mount's target selection. */
export async function invokeWordPressApi<T = unknown>(
  ctx: AppletCtx,
  args: { resourceId: string; func: string; params: Record<string, unknown> },
): Promise<T> {
  const method = (ctx.methods as unknown as Record<string, unknown>)["@rightplace/wp-core.apiRequest"];
  if (typeof method !== "function") throw new Error("WordPress API provider is unavailable");
  return (await (method as (input: typeof args) => Promise<unknown>)(args)) as T;
}
