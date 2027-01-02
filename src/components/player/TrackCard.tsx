"use client";

import { memo, useCallback, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import type { FadeLight } from "@/audio-engine";
import { Fader } from "./Fader";
import { Glyph } from "./Icon";
import { formatLength } from "./clock";
import { TrackTime } from "./TrackTime";
import { useFadeLight } from "./useFadeLight";

export type TrackStatus = "loading" | "ready" | "error";

/** Starting: asked for, not heard yet. Leaving: still heard, but fading out. */
export type TrackPhase = "idle" | "starting" | "playing" | "leaving";

export type TrackActions = {
  toggle: (slotIndex: number) => void;
  retry: (slotIndex: number) => void;
  open: (slotIndex: number) => void;
  add: (slotIndex: number) => void;
  seek: (slotIndex: number, seconds: number) => void;
  levelLive: (slotIndex: number, volume: number) => void;
  level: (slotIndex: number, volume: number) => void;
  dragStart: (slotIndex: number, event: PointerEvent<HTMLElement>) => void;
  nudge: (slotIndex: number, columns: number, rows: number) => void;
};

const NUDGE_KEYS: Record<string, [columns: number, rows: number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

type TrackCardProps = {
  slotIndex: number;
  trackId: string;
  fileId: string;
  name: string;
  status: TrackStatus;
  phase: TrackPhase;
  /** Asked to play, and starts by itself once it has loaded. */
  queued: boolean;
  muted: boolean;
  duration: number;
  volume: number;
  /** The whole card can be dragged. In Förbered a handle says so, in place of the dots. */
  movable: boolean;
  getPosition: (trackId: string) => number;
  /** Must be referentially stable. */
  getFadeLight: (trackId: string) => FadeLight;
  actions: TrackActions;
};

/** Primitive props and stable actions, so a card only renders for its own track. */
export const TrackCard = memo(function TrackCard({
  slotIndex,
  trackId,
  fileId,
  name,
  status,
  phase,
  queued,
  muted,
  duration,
  volume,
  movable,
  getPosition,
  getFadeLight,
  actions,
}: TrackCardProps) {
  const cardRef = useRef<HTMLElement>(null);
  useFadeLight(cardRef, trackId, fileId, phase, getFadeLight);

  const seek = useCallback(
    (seconds: number) => actions.seek(slotIndex, seconds),
    [actions, slotIndex]
  );

  function nudge(event: KeyboardEvent) {
    const step = NUDGE_KEYS[event.key];
    if (!step) return;
    event.preventDefault();
    actions.nudge(slotIndex, ...step);
  }

  const failed = status === "error";
  /** As long as there is sound, a fade out included. */
  const sounding = phase === "playing" || phase === "leaving";
  const waiting = queued || phase === "starting";

  return (
    <article
      ref={cardRef}
      className="ly-card"
      data-playing={sounding}
      data-waiting={waiting}
      aria-label={name}
      aria-busy={waiting}
      style={{ "--chars": name.length } as CSSProperties}
    >
      <button
        type="button"
        className="ly-play"
        onClick={() => (failed ? actions.retry(slotIndex) : actions.toggle(slotIndex))}
        aria-label={
          failed
            ? `Försök igen med ${name}`
            : phase === "playing"
              ? `Pausa ${name}`
              : phase === "leaving"
                ? `${name} tonar ut – spela vidare`
                : waiting
                  ? `Avbryt start av ${name}`
                  : `Spela ${name}`
        }
      >
        <span>
          <Glyph
            name={failed ? "RotateCw" : sounding ? "Pause" : "Play"}
            size={failed ? 19 : 20}
            filled={!failed}
          />
        </span>
      </button>

      <h4 className="ly-title" title={name}>
        {name}
      </h4>
      {status === "ready" ? (
        <TrackTime
          trackId={trackId}
          fileId={fileId}
          duration={duration}
          getPosition={getPosition}
          onSeek={seek}
        />
      ) : (
        <span className="ly-time" data-tone={failed ? "error" : undefined}>
          {failed ? "Gick inte att ladda" : "Laddar…"}
        </span>
      )}

      <button
        type="button"
        className="ly-open"
        onClick={() => actions.open(slotIndex)}
        onPointerDown={(e) => actions.dragStart(slotIndex, e)}
        aria-haspopup="dialog"
        aria-label={`${name}, ${formatLength(duration)} – spola och alternativ`}
      />

      {movable ? (
        <button
          type="button"
          data-slot-handle
          className="ly-more ly-grip"
          disabled={status === "loading"}
          onPointerDown={(e) => actions.dragStart(slotIndex, e)}
          onKeyDown={nudge}
          title="Dra för att flytta"
          aria-label={`Flytta ${name} – dra, eller använd piltangenterna`}
        >
          <Glyph name="GripVertical" size={20} />
        </button>
      ) : (
        // The same sheet as the name opens, so it isn't offered twice to
        // someone stepping through the page.
        <button
          type="button"
          className="ly-more"
          onPointerDown={(e) => actions.dragStart(slotIndex, e)}
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => actions.open(slotIndex)}
        >
          <Glyph name="Ellipsis" size={20} filled />
        </button>
      )}

      <div className="ly-level">
        <Glyph name={muted ? "VolumeX" : "Volume2"} size={16} className="ly-volume-icon" />
        <Fader
          value={volume}
          onLive={(v) => actions.levelLive(slotIndex, v)}
          onCommit={(v) => actions.level(slotIndex, v)}
          label={`Volym för ${name}`}
          showPercent
        />
      </div>
    </article>
  );
});

export const EmptyTrack = memo(function EmptyTrack({
  slotIndex,
  busy,
  error,
  onAdd,
}: {
  slotIndex: number;
  busy: boolean;
  error: string | null;
  onAdd: (slotIndex: number) => void;
}) {
  return (
    <button
      type="button"
      className="ly-empty"
      disabled={busy}
      onClick={() => onAdd(slotIndex)}
      aria-haspopup="dialog"
      aria-label={`Lägg till spår på plats ${slotIndex}`}
    >
      <Glyph name="Plus" size={18} />
      <span>{busy ? "Lägger till…" : (error ?? "Lägg till spår")}</span>
    </button>
  );
});
