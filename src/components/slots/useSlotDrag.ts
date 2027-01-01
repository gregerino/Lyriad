"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

/** Marks the element that is a music slot, and which one — what a drag lands on. */
export const SLOT_ATTRIBUTE = "data-music-slot";

/** Movement before a press on the handle counts as a drag rather than a tap. */
const DRAG_THRESHOLD_PX = 4;
/** How long a finger rests on a card that also scrolls before it lifts instead. */
const HOLD_MS = 260;
/** A finger that has moved this far before then is scrolling. */
const HOLD_SLOP_PX = 8;
/** Reach around each slot, so the gaps between cards aren't dead spots. */
const SLOT_REACH_PX = 6;
/** Distance from the scroller's edge at which a drag starts scrolling it. */
const SCROLL_EDGE_PX = 48;
const SCROLL_STEP_PX = 8;

type SlotDragOptions = {
  /** Marks what can be dragged and dropped on, and holds its number. */
  attribute?: string;
  /** What the slots scroll in. */
  scrollerRef?: RefObject<HTMLElement | null>;
  /** Whether what is held in `from` may land on `to` right now. */
  canDrop: (from: number, to: number) => boolean;
  onDrop: (from: number, to: number) => void;
  /** A finger that rested and let go again without dragging anywhere. */
  onHold?: (slotIndex: number) => void;
};

/**
 * Dragging a music card, or a quick mix, onto another slot. Built on pointer events rather than
 * the browser's own drag and drop, which gives no say over touch on an iPad —
 * and this way the card itself follows the finger.
 *
 * A mouse, and a finger on something that gives up scrolling (`touch-action:
 * none`), drag at once. Anywhere else on the card a finger has to rest first,
 * or the list could no longer be scrolled by its cards.
 *
 * The card is moved by writing its transform directly: only which slots are
 * involved is state, so the whole desk isn't re-rendered for every pixel.
 */
export function useSlotDrag(options: SlotDragOptions) {
  const [from, setFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  // A drag outlives many renders, and has to ask today's desk what is allowed.
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const cancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelRef.current?.(), []);

  // Keeps a lifted card's finger from scrolling the list. Listening all along,
  // since iOS ignores a listener added once the touch has begun.
  const draggingRef = useRef(false);
  useEffect(() => {
    const hold = (event: TouchEvent) => {
      if (draggingRef.current && event.cancelable) event.preventDefault();
    };
    window.addEventListener("touchmove", hold, { passive: false });
    return () => window.removeEventListener("touchmove", hold);
  }, []);

  const start = useCallback((slotIndex: number, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const attribute = optionsRef.current.attribute ?? SLOT_ATTRIBUTE;
    const card = event.currentTarget.closest<HTMLElement>(`[${attribute}]`);
    if (!card) return;
    cancelRef.current?.();

    const pointerId = event.pointerId;
    const mustHold =
      event.pointerType !== "mouse" && getComputedStyle(event.currentTarget).touchAction !== "none";
    const startX = event.clientX;
    const startY = event.clientY;
    const scroller = optionsRef.current.scrollerRef?.current;
    const startScroll = scroller?.scrollTop ?? 0;
    let x = startX;
    let y = startY;
    let active = false;
    let target: number | null = null;
    let frame = 0;
    const holdTimer = mustHold ? setTimeout(activate, HOLD_MS) : undefined;

    function activate() {
      active = true;
      draggingRef.current = true;
      setFrom(slotIndex);
      frame = requestAnimationFrame(scrollNearEdge);
    }

    function update() {
      card!.style.transform = `translate(${x - startX}px, ${y - startY + (scroller?.scrollTop ?? 0) - startScroll}px)`;
      let next: number | null = null;
      for (const slot of document.querySelectorAll<HTMLElement>(`[${attribute}]`)) {
        if (slot === card) continue;
        const rect = slot.getBoundingClientRect();
        if (
          x >= rect.left - SLOT_REACH_PX &&
          x <= rect.right + SLOT_REACH_PX &&
          y >= rect.top - SLOT_REACH_PX &&
          y <= rect.bottom + SLOT_REACH_PX
        ) {
          const index = Number(slot.getAttribute(attribute));
          if (optionsRef.current.canDrop(slotIndex, index)) next = index;
          break;
        }
      }
      if (next !== target) {
        target = next;
        setOver(next);
      }
    }

    function scrollNearEdge() {
      if (scroller) {
        const { top, bottom } = scroller.getBoundingClientRect();
        const before = scroller.scrollTop;
        if (y < top + SCROLL_EDGE_PX) scroller.scrollTop -= SCROLL_STEP_PX;
        else if (y > bottom - SCROLL_EDGE_PX) scroller.scrollTop += SCROLL_STEP_PX;
        if (scroller.scrollTop !== before) update();
      }
      frame = requestAnimationFrame(scrollNearEdge);
    }

    function onMove(e: PointerEvent) {
      if (e.pointerId !== pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!active) {
        const moved = Math.hypot(x - startX, y - startY);
        if (mustHold) {
          if (moved > HOLD_SLOP_PX) end();
          return;
        }
        if (moved < DRAG_THRESHOLD_PX) return;
        activate();
      }
      update();
    }

    function end() {
      clearTimeout(holdTimer);
      cancelAnimationFrame(frame);
      draggingRef.current = false;
      window.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      card!.style.transform = "";
      cancelRef.current = null;
      setFrom(null);
      setOver(null);
    }

    function onUp(e: PointerEvent) {
      if (e.pointerId !== pointerId) return;
      const landed = target;
      const held = active && Math.hypot(x - startX, y - startY) <= HOLD_SLOP_PX;
      if (active) swallowClick();
      end();
      if (held) return optionsRef.current.onHold?.(slotIndex);
      if (landed !== null && optionsRef.current.canDrop(slotIndex, landed)) {
        optionsRef.current.onDrop(slotIndex, landed);
      }
    }

    function onCancel(e: PointerEvent) {
      if (e.pointerId === pointerId) end();
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") end();
    }

    /** A long press is a drag here, not a request for the browser's menu. */
    function onContextMenu(e: Event) {
      if (mustHold) e.preventDefault();
    }

    window.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown);
    cancelRef.current = end;
  }, []);

  return { from, over, start };
}

/**
 * The release that ends a drag is also a press and a click: on the card, which
 * would open or play it, or on a field in the sheet that just opened under the
 * finger, which would bring up the keyboard.
 */
function swallowClick() {
  const swallow = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  for (const type of ["mousedown", "click"]) {
    window.addEventListener(type, swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener(type, swallow, { capture: true }), 100);
  }
}
