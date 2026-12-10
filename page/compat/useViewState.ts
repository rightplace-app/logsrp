import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Bundle-side useViewState shim.
 *
 * The host's hook (apps/rightplace-core/src/hooks/useViewState.ts) reads/writes
 * appcache.db via uiStore with a synchronous in-memory cache, scoped by either
 * tab id or resource id. Bundles don't have access to that cache or the
 * pane/tab system, so this thin replacement uses a per-applet, async-loaded
 * key-value store provided by the SDK and falls back to in-memory for the
 * first paint.
 *
 * Persistence backend is configured by the applet at mount time via
 * `setViewStateBackend(...)`. Until then, state is process-memory only.
 *
 * Backends are stored in a LIFO stack so two simultaneous mounts of the
 * same applet (e.g. split panes) don't trample each other. Each call
 * pushes a new backend and returns a `dispose()` that removes that
 * specific entry. The active backend is always the top of the stack —
 * the most recently mounted instance wins for read/write.
 */

export interface ViewStateBackend {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

const backendStack: ViewStateBackend[] = [];

function activeBackend(): ViewStateBackend | null {
  return backendStack.length > 0 ? backendStack[backendStack.length - 1] : null;
}

/**
 * Register the SDK's viewState (or any compatible KV) at mount time.
 *
 * Returns a `dispose()` function that removes *this specific* backend
 * registration. Call dispose from the applet's unmount path.
 *
 * Legacy: passing `null` is treated as "clear all backends" for
 * backward compatibility with mount.tsx files that call
 * `setViewStateBackend(null)` on unmount. New code should capture the
 * returned disposer instead so split-pane double-mounts don't tear
 * down a sibling instance's persistence.
 */
export function setViewStateBackend(
  b: ViewStateBackend | null,
): () => void {
  if (!b) {
    backendStack.length = 0;
    return () => {};
  }
  backendStack.push(b);
  return () => {
    const i = backendStack.lastIndexOf(b);
    if (i >= 0) backendStack.splice(i, 1);
  };
}

const memoryCache = new Map<string, unknown>();

interface UseViewStateOptions {
  scope?: "auto" | "resource" | "tab";
}

export function useViewState<T extends object>(
  pageKey: string,
  defaultState: T,
  _options?: UseViewStateOptions,
): [T, (patch: Partial<T>) => void] {
  const ref = useRef<T>(defaultState);
  const [state, setState] = useState<T>(() => {
    const seed = memoryCache.get(pageKey);
    return seed ? ({ ...defaultState, ...(seed as Partial<T>) } as T) : defaultState;
  });
  ref.current = state;

  // Async hydrate from backend on mount.
  useEffect(() => {
    let cancelled = false;
    const b = activeBackend();
    if (!b) return;
    void b
      .get(pageKey)
      .then((raw) => {
        if (cancelled || raw == null) return;
        const merged = { ...defaultState, ...(raw as Partial<T>) } as T;
        memoryCache.set(pageKey, merged);
        ref.current = merged;
        setState(merged);
      })
      .catch((err) => console.warn(`[useViewState] load ${pageKey}:`, err));
    return () => {
      cancelled = true;
    };
    // defaultState is a fresh object each render — don't include it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageKey]);

  const setStatePatch = useCallback(
    (patch: Partial<T>) => {
      const next = { ...ref.current, ...patch } as T;
      ref.current = next;
      memoryCache.set(pageKey, next);
      setState(next);
      const b = activeBackend();
      if (b) {
        void b.set(pageKey, next).catch((err) =>
          console.warn(`[useViewState] save ${pageKey}:`, err),
        );
      }
    },
    [pageKey],
  );

  return [state, setStatePatch];
}
