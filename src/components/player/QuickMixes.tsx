"use client";

import type { CSSProperties } from "react";
import type { MixPreset } from "@/types/domain";
import { Glyph, SceneSymbol } from "./Icon";
import { symbolFor } from "./symbols";

export const MIX_POSITIONS = [1, 2, 3, 4, 5];

type QuickMixesProps = {
  presets: MixPreset[];
  selectedId: string | null;
  onApply: (preset: MixPreset) => void;
  /** An empty key: save what is playing there. */
  onSaveTo: (position: number) => void;
  canUndo: boolean;
  onUndo: () => void;
};

export function QuickMixes({
  presets,
  selectedId,
  onApply,
  onSaveTo,
  canUndo,
  onUndo,
}: QuickMixesProps) {
  return (
    <section className="ly-band ly-mixes" aria-label="Snabbmixar">
      <div className="ly-mix-keys">
        {MIX_POSITIONS.map((position) => {
          const preset = presets.find((p) => p.position === position);
          if (!preset) {
            return (
              <button
                key={position}
                type="button"
                className="ly-mix"
                data-empty="true"
                onClick={() => onSaveTo(position)}
                aria-haspopup="dialog"
                aria-label={`Spara aktuell mix på plats ${position}`}
                style={{ "--chars": 6 } as CSSProperties}
              >
                <span className="ly-mix-face">
                  <span>+ Mix</span>
                </span>
              </button>
            );
          }
          const symbol = symbolFor(preset.name);
          return (
            <button
              key={position}
              type="button"
              className="ly-mix"
              aria-pressed={preset.id === selectedId}
              onClick={() => onApply(preset)}
              title={preset.name}
              style={{ "--chars": preset.name.length } as CSSProperties}
            >
              <span className="ly-mix-face">
                {symbol && <SceneSymbol name={symbol} size={21} />}
                <span>{preset.name}</span>
              </span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="ly-icon-button"
        onClick={onUndo}
        disabled={!canUndo}
        title="Ångra – tillbaka till föregående mix"
        aria-label="Ångra mixbyte"
      >
        <Glyph name="Undo2" size={20} />
      </button>
    </section>
  );
}

/** Takes the quick mixes' place while a draft is open. */
export function PrepareBar({
  mixName,
  onOpenMix,
  onCancel,
  saving,
}: {
  mixName: string | null;
  onOpenMix: () => void;
  onCancel: () => void;
  saving: boolean;
}) {
  return (
    <section className="ly-band ly-prepare-bar" aria-label="Förbered">
      <button type="button" onClick={onOpenMix} aria-haspopup="dialog">
        <Glyph name="PencilLine" size={18} />
        <span className="ly-truncate">{mixName ?? "Välj snabbmix"}</span>
      </button>
      <p>Ändra volym och byt favoriter</p>
      <button type="button" onClick={onCancel} disabled={saving}>
        Avbryt
      </button>
    </section>
  );
}
