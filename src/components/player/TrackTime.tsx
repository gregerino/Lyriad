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
  withLine?: boolean;
};

/**
 * Elapsed time and timeline. The position advances without the engine saying
 * so, and it is written straight into these two elements — nothing above them
 * renders for it — and only while they are on screen.
 *
 * Plain text with no live region, so a screen reader reads it when asked and
 * never once a second.
 */
export function TrackTime({ trackId, fileId, duration, getPosition, withLine }: TrackTimeProps) {
  const timeRef = useRef<HTMLSpanElement>(null);
  const elapsedRef = useRef<HTMLSpanElement>(null);
  const progressRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const time = timeRef.current;
    if (!time) return;
    let visible = true;
    let shown = "";

    function write() {
      if (!visible) return;
      const position = getPosition(trackId);
      const text = formatClock(position);
      if (text === shown) return;
      shown = text;
      if (elapsedRef.current) elapsedRef.current.textContent = text;
      if (progressRef.current) {
        const progress = duration > 0 ? Math.min(1, position / duration) : 0;
        progressRef.current.style.transform = `scaleX(${progress.toFixed(4)})`;
      }
    }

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
    };
  }, [trackId, fileId, duration, getPosition]);

  return (
    <>
      <span ref={timeRef} className="ly-time">
        <span ref={elapsedRef}>00:00</span> / {formatLength(duration)}
      </span>
      {withLine && (
        <span className="ly-line" aria-hidden="true">
          <span ref={progressRef} />
        </span>
      )}
    </>
  );
}
