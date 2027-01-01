"use client";

import { memo, useEffect, useRef } from "react";
import { Glyph, SceneSymbol } from "./Icon";
import type { TrackStatus } from "./TrackCard";
import { isSymbolName, symbolFor } from "./symbols";

const FLASH_MS = 220;

export type PadActions = {
  /** Resolves the press: a plain pad fires, a looping one toggles. */
  press: (setId: string, slotIndex: number) => void;
  retry: (setId: string, slotIndex: number) => void;
};

type OneShotKeyProps = {
  setId: string;
  slotIndex: number;
  name: string;
  icon: string | null;
  loop: boolean;
  /** Stays lit until pressed again: a loop, or a long sound that is playing. */
  lit: boolean;
  status: TrackStatus;
  actions: PadActions;
  /** Set in Förbered, where a favourite is swapped rather than played. */
  onEdit?: () => void;
};

export const OneShotKey = memo(function OneShotKey({
  setId,
  slotIndex,
  name,
  icon,
  loop,
  lit,
  status,
  actions,
  onEdit,
}: OneShotKeyProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const flash = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (flash.current) clearTimeout(flash.current);
    },
    []
  );

  function press() {
    if (onEdit) return onEdit();
    if (status === "error") return actions.retry(setId, slotIndex);
    actions.press(setId, slotIndex);
    if (loop) return;
    // Written on the element: the sound is already on its way, and the light
    // neither waits for a render nor causes one. A new press starts it over.
    ref.current?.setAttribute("data-shot", "true");
    if (flash.current) clearTimeout(flash.current);
    flash.current = setTimeout(() => ref.current?.removeAttribute("data-shot"), FLASH_MS);
  }

  const symbol = isSymbolName(icon) ? icon : (symbolFor(name) ?? "magi");

  return (
    <button
      ref={ref}
      type="button"
      className="ly-key"
      onClick={press}
      disabled={status === "loading" && !onEdit}
      aria-pressed={loop || lit ? lit : undefined}
      aria-label={
        onEdit
          ? `Byt favorit: ${name}`
          : status === "error"
            ? `${name} gick inte att ladda – försök igen`
            : status === "loading"
              ? `${name}, laddar`
              : loop
                ? `${name}, loop`
                : name
      }
      title={name}
    >
      {status === "error" ? (
        <Glyph name="RotateCw" size={28} />
      ) : (
        <SceneSymbol name={symbol} size={30} />
      )}
      <span className="ly-key-name">
        {status === "loading" ? "Laddar…" : status === "error" ? "Försök igen" : name}
      </span>
      {loop && <Glyph name="Repeat" size={13} className="ly-key-loop" />}
      {onEdit && <Glyph name="PencilLine" size={13} className="ly-key-pencil" />}
    </button>
  );
});

export function EmptyKey({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="ly-key"
      data-empty="true"
      onClick={onClick}
      aria-haspopup="dialog"
      aria-label={label}
    >
      <Glyph name="Plus" size={20} />
    </button>
  );
}
