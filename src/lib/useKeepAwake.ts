"use client";

import { useEffect } from "react";

/**
 * Keeps the screen on for as long as Lyriad is open. A GM leaves the desk lit
 * on the table for hours; the device dimming mid-scene means fumbling for a
 * passcode right when a pad needs hitting.
 *
 * The browser drops a wake lock whenever the tab is hidden, so it is taken
 * again each time the page comes back. Some browsers (Safari among them) also
 * refuse a lock until the user has touched the page, so a refused request is
 * retried on the next tap rather than given up on.
 */
export function useKeepAwake() {
  useEffect(() => {
    if (!("wakeLock" in navigator)) return;

    let sentinel: WakeLockSentinel | null = null;
    let pending = false;
    let disposed = false;

    const acquire = async () => {
      if (disposed || pending || document.visibilityState !== "visible") return;
      if (sentinel && !sentinel.released) return;
      pending = true;
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (disposed) {
          void lock.release();
          return;
        }
        sentinel = lock;
      } catch {
        // Not allowed yet (no user gesture, low battery mode, permissions
        // policy). The next tap or return to the tab tries again.
      } finally {
        pending = false;
      }
    };

    const onVisibility = () => void acquire();
    const onGesture = () => void acquire();

    void acquire();
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("pointerdown", onGesture, { capture: true });
    document.addEventListener("keydown", onGesture, { capture: true });

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("pointerdown", onGesture, { capture: true });
      document.removeEventListener("keydown", onGesture, { capture: true });
      void sentinel?.release();
    };
  }, []);
}

/** Mounted once in the root layout; renders nothing. */
export function KeepAwake() {
  useKeepAwake();
  return null;
}
