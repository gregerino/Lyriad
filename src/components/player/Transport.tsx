"use client";

import { Fader } from "./Fader";
import { Glyph } from "./Icon";

type TransportProps = {
  state: "playing" | "paused" | "idle";
  canPlay: boolean;
  onToggle: () => void;
  onStop: () => void;
  master: number;
  onMasterLive: (volume: number) => void;
  onMaster: (volume: number) => void;
  fadeMs: number | null;
  onOpenFade: () => void;
};

export function Transport({
  state,
  canPlay,
  onToggle,
  onStop,
  master,
  onMasterLive,
  onMaster,
  fadeMs,
  onOpenFade,
}: TransportProps) {
  const label = state === "playing" ? "Pausa alla" : state === "paused" ? "Fortsätt" : "Spela";
  const seconds = (fadeMs ?? 0) / 1000;

  return (
    <section className="ly-band ly-transport" aria-label="Uppspelning">
      <button
        type="button"
        className="ly-go"
        onClick={onToggle}
        disabled={!canPlay}
        aria-label={label}
      >
        <span className="ly-go-disc">
          <Glyph name={state === "playing" ? "Pause" : "Play"} size={21} filled />
        </span>
        <span className="ly-go-label">{label}</span>
      </button>
      <button
        type="button"
        className="ly-icon-button"
        onClick={onStop}
        title="Stopp – tystar allt och spolar tillbaka"
        aria-label="Stopp"
      >
        <Glyph name="Square" size={18} />
      </button>
      <span className="ly-divider" />
      <div className="ly-master-fader">
        <Glyph name="Volume2" size={20} className="ly-volume-icon" />
        <Fader
          value={master}
          onLive={onMasterLive}
          onCommit={onMaster}
          label="Huvudvolym"
          showPercent
        />
      </div>
      <span className="ly-divider" />
      <button
        type="button"
        className="ly-fade-button"
        onClick={onOpenFade}
        aria-haspopup="dialog"
        aria-label={`Toning ${seconds} sekunder`}
      >
        <span className="ly-fade-label">Toning</span>
        <b>{seconds} s</b>
        <Glyph name="ChevronDown" size={16} />
      </button>
    </section>
  );
}
