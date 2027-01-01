"use client";

import { useEffect, useState } from "react";
import type { Campaign, Scene } from "@/types/domain";

export type NavScene = Pick<Scene, "id" | "name" | "favorite" | "campaignId">;
type Nav = { scenes: NavScene[]; campaigns: Campaign[] };

/** Kept between scenes, so the next desk has its tabs from the first frame. */
let cache: Nav = { scenes: [], campaigns: [] };

/** Every scene and campaign there is — what the tabs and the scene sheet list. */
export function usePlayerNav(): Nav {
  const [nav, setNav] = useState(cache);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [scenesRes, campaignsRes] = await Promise.all([
        fetch("/api/scenes").catch(() => null),
        fetch("/api/campaigns").catch(() => null),
      ]);
      const scenes = scenesRes?.ok
        ? ((await scenesRes.json()) as { scenes: NavScene[] }).scenes
        : cache.scenes;
      const campaigns = campaignsRes?.ok
        ? ((await campaignsRes.json()) as { campaigns: Campaign[] }).campaigns
        : cache.campaigns;
      cache = { scenes, campaigns };
      if (!cancelled) setNav(cache);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return nav;
}
