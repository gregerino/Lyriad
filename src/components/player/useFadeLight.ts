import { useLayoutEffect, type RefObject } from "react";
import type { FadeLight } from "@/audio-engine";
import type { TrackPhase } from "./TrackCard";

/**
 * Keeps a card as lit as its track is faded in. Read off the engine's clock for
 * every frame drawn and written straight onto the card, so light and sound can't
 * drift apart and nothing renders for it; it runs only while there is a fade to
 * follow. Sets `--fade`, 0-1, and `data-bright` once the gold is strong enough
 * to take a dark symbol.
 */
export function useFadeLight(
  cardRef: RefObject<HTMLElement | null>,
  trackId: string,
  /** Another track in the slot has a light of its own. */
  fileId: string,
  /** Every turn a fade can take shows here, which is what sets this going again. */
  phase: TrackPhase,
  getFadeLight: (trackId: string) => FadeLight
) {
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;

    function draw() {
      const { value, target } = getFadeLight(trackId);
      const light = reducedMotion ? target : value;
      card!.style.setProperty("--fade", light.toFixed(3));
      card!.dataset.bright = String(light >= 0.5);
      if (light !== target) frame = requestAnimationFrame(draw);
    }

    draw();
    return () => cancelAnimationFrame(frame);
  }, [cardRef, trackId, fileId, phase, getFadeLight]);
}
