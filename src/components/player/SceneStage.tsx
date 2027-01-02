"use client";

import {
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";

/**
 * Illustrations by scene name, until scenes carry pictures of their own. The
 * first that fits is used, so a chapter goes before the place it is set in.
 */
const SCENE_ART: [pattern: RegExp, src: string][] = [
  [/^phandalin\b.*\b(chapter|kapitel) 5\b/i, "/material/scener/phandalin-5.svg"],
  [/^phandalin\b/i, "/material/scener/phandalin.svg"],
  [/^travel\s*\/\s*exploration\b/i, "/material/scener/travel.svg"],
  [/^wave echo cave\b/i, "/material/scener/wave-echo-cave.svg"],
];
const NEUTRAL_ART = "/material/scener/neutral.svg";
/** What a narrow header should keep of a picture, where that isn't the usual right-hand side. */
const FOCUS: Record<string, string> = {
  // The obelisk, which is what sets it apart from the village in peacetime.
  "/material/scener/phandalin-5.svg": "20%",
};
const ALL_ART = [...SCENE_ART.map(([, src]) => src), NEUTRAL_ART];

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
  const wanted =
    name === null ? null : (SCENE_ART.find(([p]) => p.test(name.trim()))?.[1] ?? NEUTRAL_ART);

  // All of them, fetched ahead: a scene change then has its picture at hand.
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const images = ALL_ART.map((src) => {
      const image = new Image();
      image.onload = () => setLoaded((prev) => new Set(prev).add(src));
      image.src = src;
      return image;
    });
    return () => {
      for (const image of images) image.onload = null;
    };
  }, []);

  // The last picture stands until the wanted one can take over from it. What is
  // wanted is always the latest scene, however late another one's picture comes.
  const [shown, setShown] = useState<string | null>(null);
  if (wanted && wanted !== shown && loaded.has(wanted)) setShown(wanted);

  return (
    <div className="ly-stage">
      <div className="ly-backdrop" aria-hidden="true">
        {ALL_ART.filter((src) => loaded.has(src)).map((src) => (
          <div
            key={src}
            className="ly-backdrop-art"
            data-shown={src === shown}
            style={{ backgroundImage: `url(${src})`, "--focus": FOCUS[src] } as CSSProperties}
          />
        ))}
      </div>
      {children}
    </div>
  );
}
