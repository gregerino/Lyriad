"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

type FaderProps = {
  value: number;
  /** Every step of a drag. Moves the sound only. */
  onLive: (value: number) => void;
  /** Where the drag ended. */
  onCommit: (value: number) => void;
  label: string;
  showPercent?: boolean;
  disabled?: boolean;
};

/**
 * A level. While it is being dragged the value lives in here, so nothing else
 * renders and nothing else — a finished fade, a saved slot coming back — can
 * pull the knob out from under the finger.
 */
export function Fader({ value, onLive, onCommit, label, showPercent, disabled }: FaderProps) {
  const [drag, setDrag] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<number | null>(null);
  const commitRef = useRef(onCommit);
  useEffect(() => {
    commitRef.current = onCommit;
  });

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    function finish() {
      if (dragRef.current === null) return;
      const final = dragRef.current;
      dragRef.current = null;
      commitRef.current(final);
      setDrag(null);
    }
    // The browser's own `change`, which React's onChange is not: one event, at
    // the end. It stays away when a drag ends where it began, hence the others.
    const ends = ["change", "pointerup", "pointercancel", "blur"] as const;
    for (const type of ends) input.addEventListener(type, finish);
    return () => {
      for (const type of ends) input.removeEventListener(type, finish);
      finish();
    };
  }, []);

  const shown = drag ?? value;
  const percent = Math.round(shown * 100);

  return (
    <>
      <input
        ref={inputRef}
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={shown}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={`${percent} procent`}
        onChange={(e) => {
          const next = Number(e.target.value);
          dragRef.current = next;
          setDrag(next);
          onLive(next);
        }}
        className="lyriad-slider"
        style={{ "--slider-fill": `${(shown * 100).toFixed(1)}%` } as CSSProperties}
      />
      {showPercent && (
        <span className="ly-percent" aria-hidden="true">
          {percent} %
        </span>
      )}
    </>
  );
}
