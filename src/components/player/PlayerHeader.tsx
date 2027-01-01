"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { Popover } from "@/components/ui/Popover";
import { Glyph } from "./Icon";
import type { NavScene } from "./usePlayerNav";

/** The drawer belongs to the app's header, which the desk replaces with its own. */
export const OPEN_MENU_EVENT = "lyriad:open-menu";

/** How many tabs share the row's width before it starts to scroll. */
const TABS_IN_VIEW = 4;

type PlayerHeaderProps = {
  sceneId: string;
  sceneName: string;
  tabs: NavScene[];
  campaignName: string;
  preparing: boolean;
  saving: boolean;
  /** Absent while the scene is loading, when there is nothing to prepare. */
  onPrepare?: () => void;
  /** What the campaign button drops down. */
  campaignMenu: (close: () => void) => ReactNode;
  /** The phone has no room for tabs or the menu, and gets a sheet with both. */
  onOpenScenes: () => void;
  onOpenHelp?: () => void;
  /** Gets to stop the click when leaving would lose a draft. */
  onLeave: (event: MouseEvent) => void;
};

export function PlayerHeader({
  sceneId,
  sceneName,
  tabs,
  campaignName,
  preparing,
  saving,
  onPrepare,
  campaignMenu,
  onOpenScenes,
  onOpenHelp,
  onLeave,
}: PlayerHeaderProps) {
  const tabsRef = useRef<HTMLElement>(null);
  const campaignRef = useRef<HTMLButtonElement>(null);

  // Keeps the chosen scene in sight. Scrolls the row itself: scrollIntoView
  // would take the page along with it.
  useEffect(() => {
    const row = tabsRef.current;
    const tab = row?.querySelector<HTMLElement>("[aria-current]");
    if (!row || !tab) return;
    row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  }, [sceneId, tabs.length]);

  return (
    <header className="ly-header">
      <div className="ly-nav">
        <Link href="/" className="ly-brand ly-cinzel" onClick={onLeave}>
          <Image src="/appikon/lyriad-96.png" alt="" width={96} height={96} priority unoptimized />
          Lyriad
        </Link>

        <Popover
          className="ly-campaign"
          panelClassName="ly-menu"
          trigger={({ open, toggle }) => (
            <button
              ref={campaignRef}
              type="button"
              className="ly-campaign-button ly-link"
              onClick={toggle}
              aria-expanded={open}
              aria-label={`Kampanj: ${campaignName}`}
            >
              <span>{campaignName}</span>
              <Glyph name="ChevronDown" size={16} />
            </button>
          )}
        >
          {({ close }) =>
            campaignMenu(() => {
              close();
              campaignRef.current?.focus();
            })
          }
        </Popover>

        <div className="ly-nav-actions">
          <button
            type="button"
            className="ly-prepare ly-link"
            data-save={preparing}
            onClick={onPrepare}
            disabled={!onPrepare || saving}
          >
            <Glyph name={preparing ? "Save" : "PencilLine"} size={19} />
            {saving ? "Sparar…" : preparing ? "Spara" : "Förbered"}
          </button>
          <button
            type="button"
            className="ly-icon-button"
            onClick={onOpenHelp}
            disabled={!onOpenHelp}
            aria-haspopup="dialog"
            aria-label="Hjälp och verktyg"
          >
            <Glyph name="CircleHelp" size={22} />
          </button>
        </div>
      </div>

      <nav
        ref={tabsRef}
        aria-label="Scener"
        className="ly-tabs"
        data-many={tabs.length > TABS_IN_VIEW}
      >
        {tabs.map((scene) => (
          <Link
            key={scene.id}
            href={`/scenes/${scene.id}`}
            className="ly-tab"
            aria-current={scene.id === sceneId ? "page" : undefined}
            onClick={onLeave}
          >
            <span className="ly-truncate">{scene.name}</span>
          </Link>
        ))}
      </nav>

      <div className="ly-phone-scene">
        <button
          type="button"
          className="ly-icon-button"
          aria-label="Öppna meny"
          onClick={() => window.dispatchEvent(new Event(OPEN_MENU_EVENT))}
        >
          <Glyph name="Menu" size={21} />
        </button>
        <button
          type="button"
          className="ly-cinzel"
          onClick={onOpenScenes}
          aria-haspopup="dialog"
          aria-label={`Scen: ${sceneName}. Byt scen`}
        >
          <span className="ly-truncate">{sceneName}</span>
          <Glyph name="ChevronDown" size={17} />
        </button>
      </div>
    </header>
  );
}
