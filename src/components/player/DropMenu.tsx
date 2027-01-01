"use client";

import { useRef, type ReactNode } from "react";
import { Popover } from "@/components/ui/Popover";
import { Glyph, type GlyphName } from "./Icon";

/** A name with an arrow that drops down a panel of rows, without covering the desk. */
export function DropMenu({
  label,
  text,
  icon,
  className,
  buttonClassName = "",
  panelClassName = "",
  children,
}: {
  /** What it is called to someone who can't see where it sits. */
  label: string;
  text?: string;
  /** In place of the text and the arrow. */
  icon?: GlyphName;
  className: string;
  buttonClassName?: string;
  panelClassName?: string;
  children: (close: () => void) => ReactNode;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  return (
    <Popover
      className={className}
      panelClassName={`ly-menu ${panelClassName}`}
      trigger={({ open, toggle }) => (
        <button
          ref={buttonRef}
          type="button"
          className={`${icon ? "ly-icon-button" : "ly-menu-button"} ly-link ${buttonClassName}`}
          onClick={toggle}
          aria-expanded={open}
          aria-label={label}
        >
          {icon ? (
            <Glyph name={icon} size={19} />
          ) : (
            <>
              <span className="ly-truncate">{text}</span>
              <Glyph name="ChevronDown" size={16} />
            </>
          )}
        </button>
      )}
    >
      {({ close }) =>
        children(() => {
          close();
          // The row that was pressed goes away with the panel.
          buttonRef.current?.focus();
        })
      }
    </Popover>
  );
}
