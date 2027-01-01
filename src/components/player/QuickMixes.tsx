"use client";

import type { CSSProperties } from "react";
import { useSlotDrag } from "@/components/slots/useSlotDrag";
import type { MixPreset } from "@/types/domain";
import { DropMenu } from "./DropMenu";
import { Glyph, SceneSymbol } from "./Icon";
import { Row } from "./sheets";
import { symbolFor } from "./symbols";

export const MIX_POSITIONS = [1, 2, 3, 4, 5];
const MIX_ATTRIBUTE = "data-mix-slot";

type QuickMixesProps = {
  presets: MixPreset[];
  selectedId: string | null;
  /** Plays a mix, or stops the one that is playing. */
  onPress: (preset: MixPreset) => void;
  onEdit: (preset: MixPreset) => void;
  onMove: (from: number, to: number) => void;
  /** An empty key: make a mix there. */
  onSaveTo: (position: number) => void;
  canUndo: boolean;
  onUndo: () => void;
};

export function QuickMixes({
  presets,
  selectedId,
  onPress,
  onEdit,
  onMove,
  onSaveTo,
  canUndo,
  onUndo,
}: QuickMixesProps) {
  const drag = useSlotDrag({
    attribute: MIX_ATTRIBUTE,
    canDrop: (from, to) => from !== to,
    onDrop: onMove,
    onHold: (position) => {
      const preset = presets.find((p) => p.position === position);
      if (preset) onEdit(preset);
    },
  });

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
                {...{ [MIX_ATTRIBUTE]: position }}
                data-empty="true"
                data-target={drag.over === position}
                onClick={() => onSaveTo(position)}
                aria-haspopup="dialog"
                aria-label={`Skapa mix på plats ${position}`}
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
              {...{ [MIX_ATTRIBUTE]: position }}
              className="ly-mix"
              aria-pressed={preset.id === selectedId}
              data-dragging={drag.from === position}
              data-target={drag.over === position}
              onClick={() => onPress(preset)}
              onPointerDown={(e) => drag.start(position, e)}
              onContextMenu={(e) => {
                e.preventDefault();
                // A finger's long press ends up here too, but is the drag's.
                if ((e.nativeEvent as PointerEvent).pointerType !== "touch") onEdit(preset);
              }}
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
      {presets.length > 0 && (
        <DropMenu
          className="ly-mix-edit"
          panelClassName="ly-mix-menu"
          label="Redigera mixar"
          icon="PencilLine"
        >
          {(close) => (
            <>
              <h3>Redigera mix</h3>
              {presets
                .toSorted((a, b) => (a.position ?? 9) - (b.position ?? 9))
                .map((preset) => (
                  <Row
                    key={preset.id}
                    label={preset.name}
                    note={preset.position ? `plats ${preset.position}` : "utan plats"}
                    onClick={() => {
                      close();
                      onEdit(preset);
                    }}
                  />
                ))}
            </>
          )}
        </DropMenu>
      )}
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
