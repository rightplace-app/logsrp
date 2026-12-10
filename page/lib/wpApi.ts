import type { AppletCtx } from "@rightplace/applet-sdk/v2";

/** Call the WordPress API through this Applet's own backend method `wordpressRequest`, which
 *  calls `@rightplace/wp-core.apiRequest` on the site's Resource (a page calls only its own methods). */
export async function invokeWordPressApi<T = unknown>(
  ctx: AppletCtx,
  args: { resourceId: string; func: string; params: Record<string, unknown> },
): Promise<T> {
  const method = (ctx.methods as unknown as Record<string, unknown>)["@rightplace/logs.wordpressRequest"];
  if (typeof method !== "function") throw new Error("WordPress API provider is unavailable");
  return (await (method as (input: unknown) => Promise<unknown>)({ wpResourceId: args.resourceId, func: args.func, params: args.params })) as T;
}
