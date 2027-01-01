"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

/**
 * Illustrations by scene name, until scenes carry pictures of their own. Only
 * the village has one; everywhere else the header is plain warm dark.
 */
const SCENE_ART: [pattern: RegExp, src: string][] = [[/phandalin/i, "/material/village.jpg"]];

/** A scene's own page, which is a desk from edge to edge. */
export function isSceneDesk(pathname: string): boolean {
  return /^\/scenes\/[^/]+$/.test(pathname);
}

let sceneName: string | null = null;
const listeners = new Set<() => void>();

/** Called by the desk once it knows which scene it is showing. */
export function setStageScene(name: string) {
  if (name === sceneName) return;
  sceneName = name;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The room the desk stands in. It stays mounted from scene to scene — the desk
 * itself is rebuilt for each — which is what lets one scene's picture fade into
 * the next. Its height is set by the header, never by the picture.
 */
export function SceneStage({ children }: { children: ReactNode }) {
  const name = useSyncExternalStore(
    subscribe,
    () => sceneName,
    () => null
  );
  const current = name === null ? null : (SCENE_ART.find(([p]) => p.test(name))?.[1] ?? null);

  // Pictures already shown stay as layers, so leaving one can fade as well.
  const [layers, setLayers] = useState<string[]>([]);
  if (current && !layers.includes(current)) setLayers([...layers, current]);

  return (
    <div className="ly-stage">
      <div className="ly-backdrop" aria-hidden="true">
        {layers.map((src) => (
          <BackdropArt key={src} src={src} shown={src === current} />
        ))}
      </div>
      {children}
    </div>
  );
}

function BackdropArt({ src, shown }: { src: string; shown: boolean }) {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const image = new Image();
    image.onload = () => setLoaded(true);
    image.src = src;
    return () => {
      image.onload = null;
    };
  }, [src]);
  return (
    <div
      className="ly-backdrop-art"
      data-shown={shown && loaded}
      style={{ backgroundImage: loaded ? `url(${src})` : undefined }}
    />
  );
}
