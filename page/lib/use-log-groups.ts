import { useEffect, useRef, useState } from "react";
import { createGrouper, type GroupableLine, type LogGroup } from "./log-groups.js";

const SLICE_MS = 12;
/** Grouping a long log again and again may take at most about a fifth of the time. */
const REST_FACTOR = 4;

/**
 * The groups of `lines` while `active`; null until they are first ready. The work is done in
 * short slices, so the page stays usable while a long log is grouped, and lines that arrive
 * meanwhile are taken in by the next round.
 */
export function useLogGroups(lines: GroupableLine[], active: boolean): LogGroup[] | null {
  const [groups, setGroups] = useState<LogGroup[] | null>(null);
  const latest = useRef(lines);
  latest.current = lines;
  const job = useRef({ timer: 0, busy: false, again: false, restUntil: 0 });

  useEffect(() => {
    const state = job.current;
    if (!active) return;
    if (lines.length === 0) setGroups(null);
    if (state.busy) {
      state.again = true;
      return;
    }

    const start = () => {
      const source = latest.current;
      const grouper = createGrouper();
      let next = 0;
      let spent = 0;
      const slice = () => {
        const began = performance.now();
        while (next < source.length) {
          grouper.add(source[next++]!);
          if (next % 128 === 0 && performance.now() - began > SLICE_MS) break;
        }
        spent += performance.now() - began;
        if (next < source.length) {
          state.timer = window.setTimeout(slice, 0);
          return;
        }
        if (source.length > 0) setGroups(grouper.result());
        state.restUntil = performance.now() + spent * REST_FACTOR;
        state.busy = false;
        if (state.again) schedule();
      };
      slice();
    };
    const schedule = () => {
      state.busy = true;
      state.again = false;
      state.timer = window.setTimeout(start, Math.max(0, state.restUntil - performance.now()));
    };
    schedule();
  }, [lines, active]);

  useEffect(() => {
    if (!active) return;
    const state = job.current;
    return () => {
      window.clearTimeout(state.timer);
      state.busy = false;
      state.again = false;
      state.restUntil = 0;
    };
  }, [active]);

  return groups;
}
