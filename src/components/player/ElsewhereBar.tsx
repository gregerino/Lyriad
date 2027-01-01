"use client";

import { useEffect, useState, type RefObject } from "react";
import { SLOT_ATTRIBUTE } from "@/components/slots/useSlotDrag";
import { TrackTime } from "./TrackTime";

export type PlayingTrack = {
  slotIndex: number;
  trackId: string;
  fileId: string;
  name: string;
  duration: number;
};

/**
 * Tracks that are playing where they can't be seen — scrolled away, or on the
 * bus a phone isn't showing. Pressing one goes to it.
 */
export function ElsewhereBar({
  playing,
  scrollerRef,
  getPosition,
  onReveal,
}: {
  playing: PlayingTrack[];
  scrollerRef: RefObject<HTMLDivElement | null>;
  getPosition: (trackId: string) => number;
  onReveal: (slotIndex: number) => void;
}) {
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set());

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const observer = new IntersectionObserver(
      (entries) =>
        setHidden((prev) => {
          const next = new Set(prev);
          for (const entry of entries) {
            const slot = Number(entry.target.getAttribute(SLOT_ATTRIBUTE));
            if (entry.intersectionRatio >= 0.5) next.delete(slot);
            else next.add(slot);
          }
          return next;
        }),
      { root: scroller, threshold: [0, 0.5] }
    );
    for (const slot of scroller.querySelectorAll(`[${SLOT_ATTRIBUTE}]`)) observer.observe(slot);
    return () => observer.disconnect();
  }, [scrollerRef]);

  const elsewhere = playing.filter((track) => hidden.has(track.slotIndex));
  if (elsewhere.length === 0) return null;

  return (
    <section className="ly-band ly-elsewhere" aria-label="Spelar utanför vyn">
      <p>Spelar även</p>
      {elsewhere.map((track) => (
        <button key={track.slotIndex} type="button" onClick={() => onReveal(track.slotIndex)}>
          <span className="ly-truncate">{track.name}</span>
          <TrackTime
            trackId={track.trackId}
            fileId={track.fileId}
            duration={track.duration}
            getPosition={getPosition}
          />
        </button>
      ))}
    </section>
  );
}
