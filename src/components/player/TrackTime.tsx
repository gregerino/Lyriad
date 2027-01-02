"use client";

import { useEffect, useRef } from "react";
import { formatClock, formatLength, onTick } from "./clock";

type TrackTimeProps = {
  trackId: string;
  /** Changes when another track moves into the slot, which has a position of its own. */
  fileId: string;
  duration: number;
  /** Must be referentially stable. */
  getPosition: (trackId: string) => number;
  /** Gives the time a timeline to wind the track with. Must be referentially stable. */
  onSeek?: (seconds: number) => void;
};

/**
 * Elapsed time and timeline. The position advances without the engine saying
 * so, and it is written straight into these elements — nothing above them
 * renders for it — and only while they are on screen.
 *
 * Plain text with no live region, so a screen reader reads it when asked and
 * never once a second.
 */
export function TrackTime({ trackId, fileId, duration, getPosition, onSeek }: TrackTimeProps) {
  const timeRef = useRef<HTMLSpanElement>(null);
  const elapsedRef = useRef<HTMLSpanElement>(null);
  const seekRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const time = timeRef.current;
    if (!time) return;
    let visible = true;
    let shown = "";
    /** Held while dragging, so the running time can't move the knob. */
    let scrub: number | null = null;
    const input = seekRef.current;

    function write() {
      if (!visible) return;
      const position = scrub ?? getPosition(trackId);
      const text = formatClock(position);
      if (text === shown) return;
      shown = text;
      if (elapsedRef.current) elapsedRef.current.textContent = text;
      if (input) {
        const progress = duration > 0 ? Math.min(1, position / duration) : 0;
        if (scrub === null) input.value = String(Math.floor(position));
        input.style.setProperty("--slider-fill", `${(progress * 100).toFixed(2)}%`);
        input.setAttribute("aria-valuetext", `${text} av ${formatLength(duration)}`);
      }
    }

    function drag() {
      scrub = Number(input!.value);
      write();
    }

    function letGo() {
      scrub = null;
      // Read back rather than trusting the knob: the engine clamps, and the
      // very end of a track that doesn't loop finishes it instead.
      shown = "";
      write();
    }

    // Only where the drag ends: a seek makes a streamed file fetch anew.
    function commit() {
      if (scrub === null) return;
      onSeek?.(scrub);
      letGo();
    }

    // The browser's own `change` comes once, at the end, but stays away when a
    // drag ends where it began. A cancelled touch became a scroll, not a seek.
    input?.addEventListener("input", drag);
    input?.addEventListener("change", commit);
    input?.addEventListener("pointerup", commit);
    input?.addEventListener("pointercancel", letGo);

    write();
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
      write();
    });
    observer.observe(time);
    const stop = onTick(write);
    return () => {
      stop();
      observer.disconnect();
      input?.removeEventListener("input", drag);
      input?.removeEventListener("change", commit);
      input?.removeEventListener("pointerup", commit);
      input?.removeEventListener("pointercancel", letGo);
    };
  }, [trackId, fileId, duration, getPosition, onSeek]);

  return (
    <>
      <span ref={timeRef} className="ly-time">
        <span ref={elapsedRef}>00:00</span> / {formatLength(duration)}
      </span>
      {onSeek && (
        <input
          ref={seekRef}
          type="range"
          className="lyriad-slider ly-seek"
          min={0}
          max={Math.max(1, Math.floor(duration))}
          step={1}
          defaultValue={0}
          disabled={!(duration > 0)}
          aria-label="Spola i spåret"
        />
      )}
    </>
  );
}
