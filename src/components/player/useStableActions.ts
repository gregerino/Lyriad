"use client";

import { useLayoutEffect, useRef, useState } from "react";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any signature will do; each keeps its own through T
type Actions = Record<string, (...args: any[]) => unknown>;

/**
 * The same functions for as long as the component lives, each calling its
 * newest version. Lets a card be skipped when nothing it shows has changed,
 * instead of rendering because its handlers were made anew.
 */
export function useStableActions<T extends Actions>(actions: T): T {
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  });
  const [stable] = useState(
    // eslint-disable-next-line react-hooks/refs -- only read when one of them is called, never while rendering
    () =>
      Object.fromEntries(
        Object.keys(actions).map((name) => [
          name,
          (...args: unknown[]) => latest.current[name]!(...args),
        ])
      ) as T
  );
  return stable;
}
