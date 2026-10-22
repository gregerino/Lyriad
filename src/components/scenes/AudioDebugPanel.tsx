"use client";

// TEMPORARY: see src/audio-engine/audioDebug.ts. Renders nothing unless the
// address carries ?debug=audio.

import { useState, useSyncExternalStore } from "react";
import { getDebugLog, isAudioDebugEnabled, subscribeDebugLog } from "@/audio-engine/audioDebug";

const subscribeNever = () => () => {};

export function AudioDebugPanel() {
  const enabled = useSyncExternalStore(subscribeNever, isAudioDebugEnabled, () => false);
  // The log array is mutated in place, so its length is what tells React it changed.
  const length = useSyncExternalStore(
    subscribeDebugLog,
    () => getDebugLog().length + (getDebugLog()[0] ?? ""),
    () => "",
  );
  const [copied, setCopied] = useState(false);

  if (!enabled) return null;
  const log = getDebugLog();

  return (
    <div
      data-length={length}
      className="fixed inset-x-2 bottom-2 z-[100] max-h-[45vh] overflow-auto rounded-md border border-border-strong bg-black/90 p-2 font-mono text-[10px] leading-tight text-green-300"
    >
      <button
        type="button"
        className="mb-1 rounded border border-white/40 px-2 py-1 text-white"
        onClick={() => {
          const text = [navigator.userAgent, ...log].join("\n");
          void navigator.clipboard.writeText(text).then(() => setCopied(true));
        }}
      >
        {copied ? "Kopierat" : "Kopiera allt"}
      </button>
      {[...log].reverse().map((line, i) => (
        <div key={log.length - i}>{line}</div>
      ))}
    </div>
  );
}
