"use client";

import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from "react";
import { Glyph } from "./Icon";

/**
 * What was pressed last. Safari doesn't move focus to a button it is clicked
 * or tapped on, so there `activeElement` can't say what opened a sheet.
 */
let lastPressed: HTMLElement | null = null;
if (typeof document !== "undefined") {
  document.addEventListener(
    "click",
    (e) => {
      lastPressed = e.target instanceof Element ? e.target.closest<HTMLElement>("button, a") : null;
    },
    true
  );
}

type SheetProps = {
  title: string;
  onClose: () => void;
  width?: number;
  children: ReactNode;
};

/**
 * A panel over the desk. The browser's own modal dialog: it keeps focus inside,
 * closes on Escape, and hands focus back to whatever opened it.
 */
export function Sheet({ title, onClose, width, children }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const focused = document.activeElement;
    const opener = focused instanceof HTMLElement && focused !== document.body ? focused : lastPressed;
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.close();
      // Taken out of the page rather than closed first, so the browser's own
      // hand-back can miss.
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="ly-sheet"
      style={width ? ({ "--sheet-width": `${width}px` } as CSSProperties) : undefined}
      onCancel={(e) => {
        // File pickers inside the sheet send a `cancel` of their own up here.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      // The dialog has no padding, so only the backdrop reports the dialog itself.
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <header>
        <h2 id={titleId}>{title}</h2>
        <button type="button" onClick={onClose} aria-label="Stäng" className="ly-icon-button">
          <Glyph name="X" size={20} />
        </button>
      </header>
      <div className="ly-sheet-body">{children}</div>
    </dialog>
  );
}
