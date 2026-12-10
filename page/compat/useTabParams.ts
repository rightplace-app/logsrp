import { createContext, useContext } from "react";

/**
 * Bundle-side stand-in for the host's useTabParams.
 *
 * The host's hook (apps/rightplace-core/src/hooks/useTabParams.ts) reads from
 * a TabParamsContext populated during route resolution. Bundles don't see the
 * host's router; instead the applet's mount.tsx wraps the rendered page in
 * `<TabParamsProvider value={{ resourceId: ctx.resourceId }}>` so any ported
 * source that calls `useTabParams()` lands on the same shape.
 */
export const TabParamsContext = createContext<Record<string, string>>({});

export function useTabParams<T = Record<string, string>>(): T {
  return useContext(TabParamsContext) as T;
}

export const TabParamsProvider = TabParamsContext.Provider;
