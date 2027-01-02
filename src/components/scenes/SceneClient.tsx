"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  fadeOutLingeringScene,
  ONESHOT_GROUP_ID,
  type RenewUrl,
  type TrackState,
  useAudioEngine,
} from "@/audio-engine";
import { DropMenu } from "@/components/player/DropMenu";
import { ElsewhereBar, type PlayingTrack } from "@/components/player/ElsewhereBar";
import { Fader } from "@/components/player/Fader";
import { Glyph } from "@/components/player/Icon";
import { EmptyKey, OneShotKey } from "@/components/player/OneShotKey";
import { PlayerHeader } from "@/components/player/PlayerHeader";
import { MIX_POSITIONS, PrepareBar, QuickMixes } from "@/components/player/QuickMixes";
import { setStageScene } from "@/components/player/SceneStage";
import { Sheet } from "@/components/player/Sheet";
import {
  DraftMixSheet,
  FadeSheet,
  FavoriteSheet,
  PadSheet,
  padName,
  MixSheet,
  SceneChoices,
  ScenesSheet,
  SetChoices,
  SetEditorSheet,
  SoundPicker,
  TrackSheet,
  type DraftMix,
  type MixChoice,
} from "@/components/player/sheets";
import { ToolsSheet } from "@/components/player/ToolsSheet";
import {
  EmptyTrack,
  TrackCard,
  type TrackPhase,
  type TrackStatus,
} from "@/components/player/TrackCard";
import { Transport } from "@/components/player/Transport";
import { usePlayerNav } from "@/components/player/usePlayerNav";
import { useStableActions } from "@/components/player/useStableActions";
import { AudioDebugPanel } from "@/components/scenes/AudioDebugPanel";
import type { SlotLoadState } from "@/components/slots/types";
import { SLOT_ATTRIBUTE, useSlotDrag } from "@/components/slots/useSlotDrag";
import { NoticeBar, useNotice } from "@/components/ui/Notice";
import { readActiveCampaignId, writeActiveCampaignId } from "@/lib/activeCampaign";
import { PLAYBACK_URL_TTL_SECONDS, stripExtension } from "@/lib/audio/limits";
import { FADE_SETTING_KEY } from "@/lib/fadeSetting";
import { LAST_SCENE_COOKIE } from "@/lib/lastScene";
import { useStoredSetting } from "@/lib/useStoredSetting";
import type {
  AudioFileWithMeta,
  Collection,
  MixPreset,
  MusicSlot,
  OneShotFavorite,
  OneShotSet,
  OneShotSlot,
  Scene,
} from "@/types/domain";

const musicTrackId = (slotIndex: number) => `music-${slotIndex}`;
/**
 * One-shot pads are addressed by set as well as by slot: two sets can hold the
 * same slot number, and the engine must be able to keep both loaded — a
 * looping pad in one set goes on playing while you work in another.
 */
const oneshotTrackId = (setId: string, slotIndex: number) => `oneshot-${setId}-${slotIndex}`;
const MUSIC_COLUMN_SIZE = 5;
const musicGroupId = (slotIndex: number) => (slotIndex <= MUSIC_COLUMN_SIZE ? "left" : "right");
/** The only fade lengths on offer — deliberately two presets, not a free-form field. */
const FADE_DURATIONS_MS = [3000, 5000];

/** What "Återställ ljud" puts the desk back to. Slots match the column default. */
const DEFAULT_BUS_VOLUME = 1;
const DEFAULT_SLOT_VOLUME = 0.8;

function trackPhase(track: TrackState | undefined): TrackPhase {
  if (!track?.isPlaying || track.failed) return "idle";
  if (track.starting) return "starting";
  return track.fadingOut ? "leaving" : "playing";
}

/** Which one-shot set this scene was left on, per browser. */
const ACTIVE_SET_KEY = (sceneId: string) => `lyriad:oneshot-set:${sceneId}`;
/**
 * How often a music track asks for a fresh playback URL. Well inside the URL's
 * life: the one a track starts on was signed whenever the library was fetched,
 * which can be hours before the slot was loaded.
 */
const PLAYBACK_URL_RENEW_MS = (PLAYBACK_URL_TTL_SECONDS * 1000) / 4;

/** Where a music track gets a new URL from once the one it was given runs out. */
function playbackUrlRenewal(audioFileId: string): RenewUrl {
  return {
    resolve: async () => {
      const res = await fetch(`/api/audio-files/${audioFileId}/playback-url`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Kunde inte förnya ljudlänken (${res.status})`);
      const { playbackUrl } = (await res.json()) as { playbackUrl: string };
      return playbackUrl;
    },
    everyMs: PLAYBACK_URL_RENEW_MS,
  };
}

/** One page of pads: the dock's two rows of six. */
const PADS_PER_PAGE = 12;
const FAVORITE_POSITIONS = [1, 2, 3, 4, 5, 6];
/** A pad longer than this is stopped by a second press rather than started over. */
const LONG_PAD_SECONDS = 20;

/** Which buses a mix holds. The one-shots' own level isn't part of the music. */
const MUSIC_BUSES = [
  { id: "left", letter: "A" },
  { id: "right", letter: "B" },
] as const;

/** A mix as it can be returned to: bus levels, track levels, and what was playing. */
type MixSnapshot = Pick<MixPreset, "groupVolumes" | "slotVolumes" | "activeTracks">;
type PastMix = { mix: MixSnapshot; selectedMixId: string | null };
const MAX_UNDO = 10;

/** A change to the scene's tracks, held back until Spara. */
type DraftOp =
  | { kind: "patch"; slotIndex: number; body: Record<string, unknown> }
  | { kind: "swap"; from: number; to: number };

/**
 * An open Förbered. The desk shows and plays the changes as they are made; what
 * is kept here is how to send them, and how things stood before.
 */
type Draft = {
  mix: DraftMix | null;
  saving: boolean;
  before: {
    musicSlots: MusicSlot[];
    presets: MixPreset[];
    favorites: OneShotFavorite[];
    history: PastMix[];
    selectedMixId: string | null;
    mix: MixSnapshot;
  };
};

type OpenSheet =
  | { kind: "scenes" | "fade" | "set" | "tools" | "draftMix" }
  | { kind: "track" | "addTrack"; slotIndex: number }
  | { kind: "pad"; setId: string; slotIndex: number }
  | { kind: "favorite" | "saveMix"; position: number }
  | { kind: "editMix"; presetId: string };

type PatchResult = { ok: boolean; status: number; error?: string; stale?: boolean };

function replaceMusicSlot(scene: Scene, slot: MusicSlot): Scene {
  return {
    ...scene,
    musicSlots: scene.musicSlots.map((s) => (s.slotIndex === slot.slotIndex ? slot : s)),
  };
}

/** Trades what two slots hold, leaving the slot numbers where they are. */
function swapSceneSlots(scene: Scene, a: number, b: number): Scene {
  const slotA = scene.musicSlots.find((s) => s.slotIndex === a);
  const slotB = scene.musicSlots.find((s) => s.slotIndex === b);
  if (!slotA || !slotB) return scene;
  return {
    ...scene,
    musicSlots: scene.musicSlots.map((s) =>
      s.slotIndex === a
        ? { ...slotB, slotIndex: a }
        : s.slotIndex === b
          ? { ...slotA, slotIndex: b }
          : s
    ),
  };
}

/** Trades the values under two keys; a key with no value stays without one. */
function swapKeys<T>(record: Record<string, T>, a: number, b: number): Record<string, T> {
  const next = { ...record };
  delete next[a];
  delete next[b];
  if (a in record) next[b] = record[a];
  if (b in record) next[a] = record[b];
  return next;
}

function replaceOneShotSlot(sets: OneShotSet[], slot: OneShotSlot): OneShotSet[] {
  return sets.map((set) =>
    set.id === slot.setId
      ? { ...set, slots: set.slots.map((s) => (s.slotIndex === slot.slotIndex ? slot : s)) }
      : set
  );
}

/** The stored slot as the set currently has it — the value an optimistic edit reverts to. */
function findOneShotSlot(
  sets: OneShotSet[],
  setId: string,
  slotIndex: number
): OneShotSlot | undefined {
  return sets
    .find((set) => set.id === setId)
    ?.slots.find((slot) => slot.slotIndex === slotIndex);
}

type SceneClientProps = { sceneId: string };

export function SceneClient({ sceneId }: SceneClientProps) {
  const router = useRouter();

  const { notify, notice, dismiss } = useNotice();

  const [scene, setScene] = useState<Scene | null>(null);
  /** Every set there is — they belong to no scene, so this desk can show any of them. */
  const [oneShotSets, setOneShotSets] = useState<OneShotSet[]>([]);
  const [audioFiles, setAudioFiles] = useState<AudioFileWithMeta[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  const [musicLoadState, setMusicLoadState] = useState<Record<number, SlotLoadState>>({});
  const [musicAssigning, setMusicAssigning] = useState<Record<number, boolean>>({});
  const [musicSlotErrors, setMusicSlotErrors] = useState<Record<number, string | null>>({});
  // One-shot state is keyed by the pad's engine id, which carries its set — the
  // same slot number exists in every set of the scene.
  const [oneshotLoadState, setOneshotLoadState] = useState<Record<string, SlotLoadState>>({});
  const [oneshotAssigning, setOneshotAssigning] = useState<Record<string, boolean>>({});
  const [oneshotSlotErrors, setOneshotSlotErrors] = useState<Record<string, string | null>>({});
  const [creatingSet, setCreatingSet] = useState(false);

  /** Ticked fade length, applied to both directions of master play/pause. */
  const [fadeDurationMs, setFadeDurationMs] = useStoredSetting<number | null>(
    FADE_SETTING_KEY,
    null
  );
  /**
   * The set the pad grid is showing. Remembered per scene even though sets are
   * shared: which bank of pads a scene wants is a property of the scene as
   * played, so a table that ended last week in "Strid" opens there again.
   */
  const [storedSetId, setStoredSetId] = useStoredSetting<string | null>(
    ACTIVE_SET_KEY(sceneId),
    null
  );
  const nav = usePlayerNav();
  /** Null shows every campaign's favourites at once. */
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);

  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [page, setPage] = useState(0);
  /** Where there is one row of pads: whether it holds the favourites. */
  const [showFavorites, setShowFavorites] = useState(false);
  /** Which bus a phone is showing. */
  const [shownBus, setShownBus] = useState<"left" | "right">("left");
  const scrollerRef = useRef<HTMLDivElement>(null);

  const [favorites, setFavorites] = useState<OneShotFavorite[]>([]);
  const [selectedMixId, setSelectedMixId] = useState<string | null>(null);
  const [history, setHistory] = useState<PastMix[]>([]);
  /** What Pausa alla let go of, and Fortsätt takes up again. */
  const [pausedSlots, setPausedSlots] = useState<number[]>([]);
  /** Asked to play before their audio had arrived; they start when it does. */
  const [queuedSlots, setQueuedSlots] = useState<number[]>([]);

  const [draft, setDraftState] = useState<Draft | null>(null);
  /** Read by writes that began before the latest render. */
  const draftRef = useRef<Draft | null>(null);
  const draftOpsRef = useRef<DraftOp[]>([]);
  function setDraft(next: Draft | null) {
    draftRef.current = next;
    setDraftState(next);
  }

  const [mixPresets, setMixPresets] = useState<MixPreset[]>([]);
  const [deletingScene, setDeletingScene] = useState(false);

  const loadedMusicRef = useRef<Record<number, string>>({});
  /** Engine pad id → the audio file id currently decoded into it. */
  const loadedOneshotRef = useRef<Record<string, string>>({});
  /**
   * Tail of the line every write to a music slot waits in. Slots are addressed
   * by number, so a write overtaking a swap would land on the wrong track.
   */
  const musicWritesRef = useRef<Promise<unknown>>(Promise.resolve());
  /** Counts swaps, so an answer from before one isn't written over what came after. */
  const swapCountRef = useRef(0);
  const persistTimers = useRef<
    Record<string, { timer: ReturnType<typeof setTimeout>; run: () => void }>
  >({});

  const {
    tracks,
    oneShots,
    masterVolume,
    groups,
    loadTrackFromUrl,
    getTrackSource,
    loadOneShotFromUrl,
    play,
    pause,
    fadeIn,
    fadeOut,
    stop,
    seek,
    getPosition,
    getFadeLight,
    crossfade,
    applyMix,
    stopAll,
    setVolume,
    setLoop,
    setMuted,
    removeTrack,
    swapTracks,
    setMasterVolume,
    setGroupVolume,
    triggerOneShot,
    stopOneShot,
    setOneShotVolume,
    setOneShotLoop,
    removeOneShotSlot,
  } = useAudioEngine(sceneId, scene?.name);

  const activeSet = oneShotSets.find((set) => set.id === storedSetId) ?? oneShotSets[0] ?? null;

  const audioFilesById = useMemo(
    () => new Map(audioFiles.map((f) => [f.id, f])),
    [audioFiles]
  );
  async function fetchAll() {
    setLoadError(null);
    try {
      const [sceneRes, filesRes, setsRes, presetsRes, collectionsRes, favoritesRes] =
        await Promise.all([
          fetch(`/api/scenes/${sceneId}`),
          fetch("/api/audio-files"),
          fetch("/api/oneshot-sets"),
          fetch(`/api/scenes/${sceneId}/mix-presets`),
          fetch("/api/collections"),
          fetch("/api/oneshot-favorites"),
        ]);
      if (sceneRes.status === 404) {
        setNotFound(true);
        return;
      }
      if (!sceneRes.ok || !filesRes.ok || !setsRes.ok) throw new Error("Kunde inte ladda scenen");
      const { scene: sceneData } = await sceneRes.json();
      const { audioFiles: files } = await filesRes.json();
      const { sets } = await setsRes.json();
      setScene(sceneData);
      setAudioFiles(files);
      setOneShotSets(sets);
      // Only used to filter the slot pickers, so a failure here costs the
      // picker its collection filter rather than the whole scene.
      if (collectionsRes.ok) {
        const { collections: cols } = await collectionsRes.json();
        setCollections(cols);
      }
      if (presetsRes.ok) {
        const { presets } = await presetsRes.json();
        setMixPresets(presets);
      }
      if (favoritesRes.ok) {
        const { favorites: rows } = await favoritesRes.json();
        setFavorites(rows);
      }
      if (!presetsRes.ok || !favoritesRes.ok) {
        notify("Snabbmixar och favoriter kunde inte läsas in.", { tone: "danger" });
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Kunde inte ladda scenen");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch-on-mount, no external subscription to hang this off
    void fetchAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchAll only depends on sceneId, which is stable for the component's lifetime (page.tsx keys on it)
  }, [sceneId]);

  useLayoutEffect(() => {
    if (scene) setStageScene(scene.name);
  }, [scene]);

  // Opening a scene takes the tabs to its campaign: going there is itself a
  // statement about which game is being run.
  const sceneCampaignId = scene?.campaignId;
  useEffect(() => {
    if (sceneCampaignId) writeActiveCampaignId(sceneCampaignId);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading a cookie, nothing to subscribe to
    setActiveCampaignId(sceneCampaignId ?? readActiveCampaignId());
  }, [sceneCampaignId]);

  // Remembers the most recently opened scene so "/" can land back on its mixer view.
  useEffect(() => {
    if (!scene) return;
    const maxAgeSeconds = 60 * 60 * 24 * 365;
    document.cookie = `${LAST_SCENE_COOKIE}=${scene.id}; path=/; max-age=${maxAgeSeconds}; samesite=lax`;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the id needs to re-trigger this; other scene field edits shouldn't rewrite the cookie
  }, [scene?.id]);

  async function loadMusicAudio(
    slotIndex: number,
    audioFileId: string,
    volume: number,
    loop: boolean,
    fresh = false
  ) {
    const file = audioFilesById.get(audioFileId);
    if (!file) {
      setMusicLoadState((prev) => ({
        ...prev,
        [slotIndex]: { status: "error", message: "Ljudfilen hittades inte i biblioteket" },
      }));
      return;
    }
    setMusicLoadState((prev) => ({ ...prev, [slotIndex]: { status: "loading" } }));
    try {
      // A retry gets a new URL: the old one may be the very thing that failed.
      const url = fresh ? await playbackUrlRenewal(audioFileId).resolve() : file.playbackUrl;
      await loadTrackFromUrl(
        musicTrackId(slotIndex),
        file.filename,
        url,
        musicGroupId(slotIndex),
        { volume, loop, sourceKey: audioFileId, renewUrl: playbackUrlRenewal(audioFileId) }
      );
      setMusicLoadState((prev) => ({ ...prev, [slotIndex]: { status: "loaded" } }));
    } catch {
      setMusicLoadState((prev) => ({
        ...prev,
        [slotIndex]: { status: "error", message: `Kunde inte spela upp "${file.filename}"` },
      }));
    }
  }

  async function loadOneshotAudio(
    setId: string,
    slotIndex: number,
    audioFileId: string,
    volume: number,
    loop: boolean
  ) {
    const trackId = oneshotTrackId(setId, slotIndex);
    const file = audioFilesById.get(audioFileId);
    if (!file) {
      setOneshotLoadState((prev) => ({
        ...prev,
        [trackId]: { status: "error", message: "Ljudfilen hittades inte i biblioteket" },
      }));
      return;
    }
    setOneshotLoadState((prev) => ({ ...prev, [trackId]: { status: "loading" } }));
    try {
      await loadOneShotFromUrl(trackId, file.filename, file.playbackUrl, { volume, loop });
      setOneshotLoadState((prev) => ({ ...prev, [trackId]: { status: "loaded" } }));
    } catch {
      setOneshotLoadState((prev) => ({
        ...prev,
        [trackId]: { status: "error", message: `Kunde inte spela upp "${file.filename}"` },
      }));
    }
  }

  // Keeps the audio engine in sync with the scene's persisted slot assignments:
  // loads newly-assigned files, tears down cleared ones. Guarded by refs (not
  // engine state) so it only reacts to actual assignment changes, not volume/loop edits.
  useEffect(() => {
    if (!scene) return;
    for (const slot of scene.musicSlots) {
      const trackId = musicTrackId(slot.slotIndex);
      if (slot.audioFileId) {
        if (loadedMusicRef.current[slot.slotIndex] !== slot.audioFileId) {
          loadedMusicRef.current[slot.slotIndex] = slot.audioFileId;
          if (getTrackSource(trackId) === slot.audioFileId) {
            // Already in the engine — this scene was left playing and has taken
            // its music back. Reloading would cut it off mid-bar.
            // eslint-disable-next-line react-hooks/set-state-in-effect -- mirrors what the engine already holds; the load path below sets the same state, only asynchronously
            setMusicLoadState((prev) => ({ ...prev, [slot.slotIndex]: { status: "loaded" } }));
          } else {
            void loadMusicAudio(slot.slotIndex, slot.audioFileId, slot.volume, slot.loop);
          }
        }
      } else if (loadedMusicRef.current[slot.slotIndex]) {
        delete loadedMusicRef.current[slot.slotIndex];
        removeTrack(trackId);
        setMusicLoadState((prev) => ({ ...prev, [slot.slotIndex]: { status: "idle" } }));
      }
    }
    // The set on screen and the favourites are decoded, and stay loaded for as
    // long as the scene is: switching back to a set is instant, and a looping
    // pad goes on while another set is showing. What the dock shows first is
    // fetched first, so the other pads don't compete with it.
    const shownPads = activeSet?.slots.filter((slot) => slot.audioFileId) ?? [];
    const favoritePads = favorites.flatMap(
      (f) => findOneShotSlot(oneShotSets, f.setId, f.slotIndex) ?? []
    );
    const ranked = [
      ...shownPads.slice(0, PADS_PER_PAGE),
      ...favoritePads,
      ...shownPads.slice(PADS_PER_PAGE),
      ...(activeSet?.slots.filter((slot) => !slot.audioFileId) ?? []),
    ];
    const first: (() => Promise<void>)[] = [];
    const later: (() => Promise<void>)[] = [];
    ranked.forEach((slot, rank) => {
      const trackId = oneshotTrackId(slot.setId, slot.slotIndex);
      const { audioFileId } = slot;
      if (audioFileId) {
        if (loadedOneshotRef.current[trackId] !== audioFileId) {
          loadedOneshotRef.current[trackId] = audioFileId;
          (rank < PADS_PER_PAGE + FAVORITE_POSITIONS.length ? first : later).push(async () => {
            // May have been reassigned while it waited its turn.
            if (loadedOneshotRef.current[trackId] !== audioFileId) return;
            await loadOneshotAudio(
              slot.setId,
              slot.slotIndex,
              audioFileId,
              slot.volume,
              slot.loop
            );
          });
        }
      } else if (loadedOneshotRef.current[trackId]) {
        delete loadedOneshotRef.current[trackId];
        removeOneShotSlot(trackId);
        setOneshotLoadState((prev) => ({ ...prev, [trackId]: { status: "idle" } }));
      }
    });
    void Promise.all(first.map((load) => load())).then(() => later.forEach((load) => void load()));

    // Anything held for a pad that no longer exists — a deleted set, or a slot
    // reassigned in a set that isn't showing — goes, playing or not. It decodes
    // again from its own set's pass above the next time that set is opened.
    const livePads = new Set(
      oneShotSets.flatMap((set) =>
        set.slots
          .filter((slot) => slot.audioFileId)
          .map((slot) => `${oneshotTrackId(set.id, slot.slotIndex)}:${slot.audioFileId}`)
      )
    );
    for (const [trackId, audioFileId] of Object.entries(loadedOneshotRef.current)) {
      if (livePads.has(`${trackId}:${audioFileId}`)) continue;
      delete loadedOneshotRef.current[trackId];
      removeOneShotSlot(trackId);
      setOneshotLoadState((prev) => ({ ...prev, [trackId]: { status: "idle" } }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally re-runs only on scene/set/audioFilesById changes; engine calls are ref-guarded above
  }, [scene, oneShotSets, favorites, activeSet?.id, audioFilesById]);

  // A track asked for while it was loading starts the moment it can.
  useEffect(() => {
    const ready = queuedSlots.filter((i) => musicLoadState[i]?.status === "loaded");
    if (ready.length === 0) return;
    for (const slotIndex of ready) startMusic(slotIndex);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the queue is emptied by what it was waiting for
    setQueuedSlots((prev) => prev.filter((i) => !ready.includes(i)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reacts to audio arriving; startMusic is only how
  }, [queuedSlots, musicLoadState]);

  /**
   * A file uploaded from inside a slot is already registered in the library,
   * but this page's copy of that library was fetched before it existed — so it
   * goes in here, the moment the upload finishes. Without it the assignment
   * that follows lands on an id the desk can't resolve, and the slot reads
   * "Okänd fil" over a load error until the page is reloaded.
   */
  function addUploadedFile(audioFile: AudioFileWithMeta) {
    // Appended, not prepended: the library lists oldest first.
    setAudioFiles((prev) =>
      prev.some((f) => f.id === audioFile.id) ? prev : [...prev, audioFile]
    );
  }

  function schedulePersist(key: string, fn: () => void, delay = 500) {
    const timers = persistTimers.current;
    if (timers[key]) clearTimeout(timers[key].timer);
    const run = () => {
      delete timers[key];
      fn();
    };
    timers[key] = { timer: setTimeout(run, delay), run };
  }

  /** Sends every music level still waiting out its debounce, or drops it. */
  function settleMusicTimers(how: "run" | "drop") {
    for (const [key, { timer, run }] of Object.entries(persistTimers.current)) {
      if (!key.startsWith("music-")) continue;
      clearTimeout(timer);
      if (how === "run") run();
      else delete persistTimers.current[key];
    }
  }

  // Leaving within the debounce still saves: these write straight to the server.
  useEffect(() => {
    const timers = persistTimers.current;
    return () => {
      for (const { timer, run } of Object.values(timers)) {
        clearTimeout(timer);
        if (!draftRef.current) run();
      }
    };
  }, []);

  function queueMusicWrite<T>(write: () => Promise<T>): Promise<T> {
    const result = musicWritesRef.current.then(write);
    musicWritesRef.current = result.catch(() => undefined);
    return result;
  }

  function patchMusicSlot(slotIndex: number, body: Record<string, unknown>) {
    if (draftRef.current) {
      // Shown at once, sent by Spara. One slot's edits are folded together as
      // long as no move has come between them — except a new file, which the
      // server only takes once the slot has been cleared.
      const ops = draftOpsRef.current;
      const since = ops.slice(ops.findLastIndex((op) => op.kind === "swap") + 1);
      const same = since.findLast((op) => op.kind === "patch" && op.slotIndex === slotIndex);
      if (same?.kind === "patch" && !("audioFileId" in body)) Object.assign(same.body, body);
      else ops.push({ kind: "patch", slotIndex, body: { ...body } });
      setScene((prev) => {
        const slot = prev?.musicSlots.find((s) => s.slotIndex === slotIndex);
        return prev && slot ? replaceMusicSlot(prev, { ...slot, ...body }) : prev;
      });
      return Promise.resolve<PatchResult>({ ok: true, status: 200 });
    }
    const swapCount = swapCountRef.current;
    return queueMusicWrite(() => sendMusicSlotPatch(slotIndex, body, swapCount));
  }

  async function sendMusicSlotPatch(
    slotIndex: number,
    body: Record<string, unknown>,
    swapCount: number
  ): Promise<PatchResult> {
    try {
      const res = await fetch(`/api/scenes/${sceneId}/music-slots/${slotIndex}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        return {
          ok: false,
          status: res.status,
          error: errBody?.error,
          stale: swapCount !== swapCountRef.current,
        };
      }
      const { slot } = await res.json();
      // The number may belong to another track by now; the desk already shows
      // the edit itself, moved along with its own.
      if (swapCount === swapCountRef.current && !draftRef.current) {
        setScene((prev) => (prev ? replaceMusicSlot(prev, slot) : prev));
      }
      return { ok: true, status: res.status };
    } catch {
      return {
        ok: false,
        status: 0,
        error: "Nätverksfel",
        stale: swapCount !== swapCountRef.current,
      };
    }
  }

  async function patchOneShotSlot(
    setId: string,
    slotIndex: number,
    body: Record<string, unknown>
  ): Promise<{ ok: boolean; status: number; error?: string }> {
    try {
      const res = await fetch(`/api/oneshot-sets/${setId}/slots/${slotIndex}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        return { ok: false, status: res.status, error: errBody?.error };
      }
      const { slot } = await res.json();
      setOneShotSets((prev) => replaceOneShotSlot(prev, slot));
      return { ok: true, status: res.status };
    } catch {
      return { ok: false, status: 0, error: "Nätverksfel" };
    }
  }

  /**
   * Applies an optimistic edit and, if the server refuses it, puts the old
   * value back and says so. Everything on this desk saves itself as you touch
   * it, which is only trustworthy if a save that didn't happen is visible —
   * silently keeping a value the server rejected is the worst of both.
   */
  function persist(
    run: () => Promise<{ ok: boolean; error?: string; stale?: boolean }>,
    revert: () => void,
    message: string
  ) {
    void run().then((result) => {
      if (result.ok) return;
      // Reverting addresses the slot by number, which a swap has since reused.
      if (!result.stale) revert();
      notify(result.error ?? message, { tone: "danger" });
    });
  }

  async function assignMusicSlot(slotIndex: number, audioFileId: string) {
    setMusicAssigning((prev) => ({ ...prev, [slotIndex]: true }));
    setMusicSlotErrors((prev) => ({ ...prev, [slotIndex]: null }));
    const result = await patchMusicSlot(slotIndex, { audioFileId, name: null });
    if (!result.ok) {
      if (result.status === 409) {
        setMusicSlotErrors((prev) => ({
          ...prev,
          [slotIndex]: "Platsen är redan upptagen av en annan fil.",
        }));
        await fetchAll();
      } else {
        setMusicSlotErrors((prev) => ({
          ...prev,
          [slotIndex]: result.error ?? "Kunde inte tilldela platsen",
        }));
      }
    }
    setMusicAssigning((prev) => ({ ...prev, [slotIndex]: false }));
  }

  /**
   * Clearing a slot throws away its sound, its name and its level in one click,
   * from a menu item sitting a few pixels from "rename". An undo costs one
   * PATCH to put back and spares every correct click the confirm dialog that
   * would otherwise be the alternative.
   */
  async function clearMusicSlot(slotIndex: number) {
    const previous = scene?.musicSlots.find((s) => s.slotIndex === slotIndex);
    setMusicAssigning((prev) => ({ ...prev, [slotIndex]: true }));
    const result = await patchMusicSlot(slotIndex, { audioFileId: null, name: null });
    if (result.ok) {
      setMusicSlotErrors((prev) => ({ ...prev, [slotIndex]: null }));
      if (previous?.audioFileId) {
        notify(`Musikplats ${slotIndex} rensades.`, {
          tone: "info",
          action: {
            label: "Ångra",
            onAction: () =>
              void patchMusicSlot(slotIndex, {
                audioFileId: previous.audioFileId,
                name: previous.name,
                volume: previous.volume,
                loop: previous.loop,
              }),
          },
        });
      }
    }
    setMusicAssigning((prev) => ({ ...prev, [slotIndex]: false }));
  }

  /** A slot whose audio or assignment is still on its way in has nothing settled to move. */
  function isMusicSlotBusy(slotIndex: number): boolean {
    return (
      musicLoadState[slotIndex]?.status === "loading" || (musicAssigning[slotIndex] ?? false)
    );
  }

  function canSwapMusicSlots(from: number, to: number): boolean {
    return from !== to && !isMusicSlotBusy(from) && !isMusicSlotBusy(to);
  }

  /** The page's own half of a swap. Its own inverse, so a refused one is undone by repeating it. */
  function applyMusicSwap(from: number, to: number) {
    swapCountRef.current += 1;
    swapTracks(
      { id: musicTrackId(from), groupId: musicGroupId(from) },
      { id: musicTrackId(to), groupId: musicGroupId(to) }
    );
    // Kept in step with the engine, or the sync effect would take the moved
    // files for new assignments and reload them out from under the music.
    loadedMusicRef.current = swapKeys(loadedMusicRef.current, from, to);
    setMusicLoadState((prev) => swapKeys(prev, from, to));
    setMusicSlotErrors((prev) => ({ ...prev, [from]: null, [to]: null }));
    setScene((prev) => (prev ? swapSceneSlots(prev, from, to) : prev));
    const move = (slots: number[]) =>
      slots.map((slot) => (slot === from ? to : slot === to ? from : slot));
    const moveMix = <T extends MixSnapshot>(mix: T): T => ({
      ...mix,
      slotVolumes: swapKeys(mix.slotVolumes, from, to),
      activeTracks: mix.activeTracks && swapKeys(mix.activeTracks, from, to),
    });
    setPausedSlots(move);
    setQueuedSlots(move);
    setMixPresets((prev) => prev.map(moveMix));
    setHistory((prev) => prev.map((past) => ({ ...past, mix: moveMix(past.mix) })));
  }

  /**
   * Moves a track to another slot, trading places with whatever is there. The
   * name, level and loop go with it, and a playing track plays straight on.
   */
  async function swapMusicSlots(from: number, to: number) {
    if (!scene || !canSwapMusicSlots(from, to)) return;

    // An "Ångra" still showing would put its track back into a slot number that
    // now belongs to another one.
    dismiss();

    // A level still waiting out its debounce is saved now, ahead of the swap,
    // while its slot number still means the same track.
    settleMusicTimers("run");

    applyMusicSwap(from, to);
    if (draftRef.current) {
      draftOpsRef.current.push({ kind: "swap", from, to });
      return;
    }
    const swapCount = swapCountRef.current;

    const ok = await queueMusicWrite(() => sendSwap(from, to));
    if (ok) return;
    notify("Flytten kunde inte sparas.", { tone: "danger" });
    if (swapCount === swapCountRef.current) {
      applyMusicSwap(from, to);
      return;
    }
    // More has moved since, so this one can't simply be taken back. The server
    // knows where everything is; that may reload a track, but never the wrong one.
    await musicWritesRef.current;
    const res = await fetch(`/api/scenes/${sceneId}`).catch(() => null);
    if (!res?.ok) return;
    const { scene: stored } = await res.json();
    setScene(stored);
  }

  async function sendSwap(from: number, to: number): Promise<boolean> {
    const res = await fetch(`/api/scenes/${sceneId}/music-slots/swap`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from, to }),
    }).catch(() => null);
    return res?.ok ?? false;
  }

  const slotDrag = useSlotDrag({
    scrollerRef,
    canDrop: canSwapMusicSlots,
    onDrop: (from, to) => void swapMusicSlots(from, to),
  });

  function nudgeMusicSlot(slotIndex: number, columns: number, rows: number) {
    const column = Math.floor((slotIndex - 1) / MUSIC_COLUMN_SIZE) + columns;
    const row = ((slotIndex - 1) % MUSIC_COLUMN_SIZE) + rows;
    if (column < 0 || column > 1 || row < 0 || row >= MUSIC_COLUMN_SIZE) return;
    const target = column * MUSIC_COLUMN_SIZE + row + 1;
    if (!canSwapMusicSlots(slotIndex, target)) return;
    void swapMusicSlots(slotIndex, target);
    // The track moved but the focused handle didn't; follow it, so the next
    // press carries on with the same track.
    setTimeout(() => {
      document
        .querySelector<HTMLElement>(`[${SLOT_ATTRIBUTE}="${target}"] [data-slot-handle]`)
        ?.focus();
    });
  }

  async function assignOneShotSlot(setId: string, slotIndex: number, audioFileId: string) {
    const trackId = oneshotTrackId(setId, slotIndex);
    setOneshotAssigning((prev) => ({ ...prev, [trackId]: true }));
    setOneshotSlotErrors((prev) => ({ ...prev, [trackId]: null }));
    const result = await patchOneShotSlot(setId, slotIndex, { audioFileId, name: null });
    if (!result.ok) {
      if (result.status === 409) {
        setOneshotSlotErrors((prev) => ({
          ...prev,
          [trackId]: "Platsen är redan upptagen av en annan fil.",
        }));
        await fetchAll();
      } else {
        setOneshotSlotErrors((prev) => ({
          ...prev,
          [trackId]: result.error ?? "Kunde inte tilldela platsen",
        }));
      }
    }
    setOneshotAssigning((prev) => ({ ...prev, [trackId]: false }));
  }

  async function clearOneShotSlot(setId: string, slotIndex: number) {
    const trackId = oneshotTrackId(setId, slotIndex);
    const previous = findOneShotSlot(oneShotSets, setId, slotIndex);
    setOneshotAssigning((prev) => ({ ...prev, [trackId]: true }));
    const result = await patchOneShotSlot(setId, slotIndex, { audioFileId: null, name: null });
    if (result.ok) {
      setOneshotSlotErrors((prev) => ({ ...prev, [trackId]: null }));
      if (previous?.audioFileId) {
        notify(`One-shot ${slotIndex} rensades.`, {
          tone: "info",
          action: {
            label: "Ångra",
            onAction: () =>
              void patchOneShotSlot(setId, slotIndex, {
                audioFileId: previous.audioFileId,
                name: previous.name,
                volume: previous.volume,
                loop: previous.loop,
              }),
          },
        });
      }
    }
    setOneshotAssigning((prev) => ({ ...prev, [trackId]: false }));
  }

  function handleMusicVolume(slotIndex: number, volume: number) {
    const trackId = musicTrackId(slotIndex);
    if (tracks[trackId]) setVolume(trackId, volume);
    storeMusicVolume(slotIndex, volume);
  }

  /** The level as the scene remembers it, which a mix sets without touching the sound. */
  function storeMusicVolume(slotIndex: number, volume: number) {
    const previous = scene?.musicSlots.find((s) => s.slotIndex === slotIndex)?.volume;
    if (previous === volume) return;
    setScene((prev) =>
      prev
        ? replaceMusicSlot(prev, {
            ...prev.musicSlots.find((s) => s.slotIndex === slotIndex)!,
            volume,
          })
        : prev
    );
    schedulePersist(`music-volume-${slotIndex}`, () =>
      persist(
        () => patchMusicSlot(slotIndex, { volume }),
        () => {
          if (previous === undefined) return;
          // The engine keeps what the user set — yanking a fader back mid-scene
          // would be worse than the mismatch. Only the stored value goes back.
          setScene((prev) =>
            prev
              ? replaceMusicSlot(prev, {
                  ...prev.musicSlots.find((s) => s.slotIndex === slotIndex)!,
                  volume: previous,
                })
              : prev
          );
        },
        `Volymen för musikplats ${slotIndex} kunde inte sparas.`
      )
    );
  }

  function handleMusicLoop(slotIndex: number, loop: boolean) {
    const trackId = musicTrackId(slotIndex);
    if (tracks[trackId]) setLoop(trackId, loop);
    setScene((prev) =>
      prev
        ? replaceMusicSlot(prev, {
            ...prev.musicSlots.find((s) => s.slotIndex === slotIndex)!,
            loop,
          })
        : prev
    );
    persist(
      () => patchMusicSlot(slotIndex, { loop }),
      () => {
        if (tracks[trackId]) setLoop(trackId, !loop);
        setScene((prev) =>
          prev
            ? replaceMusicSlot(prev, {
                ...prev.musicSlots.find((s) => s.slotIndex === slotIndex)!,
                loop: !loop,
              })
            : prev
        );
      },
      `Loopinställningen för musikplats ${slotIndex} kunde inte sparas.`
    );
  }

  function toggleColumnLoop(slotIndexes: number[]) {
    if (!scene) return;
    const allLooping = slotIndexes.every(
      (i) => scene.musicSlots.find((s) => s.slotIndex === i)?.loop
    );
    const next = !allLooping;
    for (const i of slotIndexes) handleMusicLoop(i, next);
  }

  function handleMusicName(slotIndex: number, name: string | null) {
    const previous = scene?.musicSlots.find((s) => s.slotIndex === slotIndex)?.name ?? null;
    setScene((prev) =>
      prev
        ? replaceMusicSlot(prev, {
            ...prev.musicSlots.find((s) => s.slotIndex === slotIndex)!,
            name,
          })
        : prev
    );
    persist(
      () => patchMusicSlot(slotIndex, { name }),
      () =>
        setScene((prev) =>
          prev
            ? replaceMusicSlot(prev, {
                ...prev.musicSlots.find((s) => s.slotIndex === slotIndex)!,
                name: previous,
              })
            : prev
        ),
      "Namnet kunde inte sparas."
    );
  }

  function handleMusicMute(slotIndex: number, muted: boolean) {
    setMuted(musicTrackId(slotIndex), muted);
  }

  /**
   * Music still playing from the scene left before this one gives way the
   * moment this scene starts music of its own, over the same fade.
   */
  function handOverFromPreviousScene() {
    fadeOutLingeringScene(fadeDurationMs ?? 0);
  }

  // The ticked fade length is a property of the scene, not of one button — every
  // way of starting or stopping music honours it, master row and slot alike.
  function startMusic(slotIndex: number) {
    const trackId = musicTrackId(slotIndex);
    handOverFromPreviousScene();
    if (fadeDurationMs) fadeIn(trackId, fadeDurationMs);
    else play(trackId);
  }

  /**
   * Pause rather than stop: the playhead survives, so pressing play again picks
   * the track up where it was.
   */
  function pauseMusic(slotIndex: number) {
    const trackId = musicTrackId(slotIndex);
    if (fadeDurationMs) fadeOut(trackId, fadeDurationMs, { then: "pause" });
    else pause(trackId);
  }

  /** The deliberate version, from the track's sheet: silence and rewind. */
  function stopMusic(slotIndex: number) {
    const trackId = musicTrackId(slotIndex);
    if (tracks[trackId]?.isPlaying && fadeDurationMs) {
      fadeOut(trackId, fadeDurationMs, { then: "stop" });
    } else stop(trackId);
  }

  const isLoaded = (slotIndex: number) => musicLoadState[slotIndex]?.status === "loaded";
  /** Sounding and meant to go on; a track on its way out has been let go of. */
  const isSounding = (slotIndex: number) => {
    const track = tracks[musicTrackId(slotIndex)];
    return Boolean(track?.isPlaying && !track.fadingOut && !track.failed);
  };

  /** One track by hand. Whatever mix was chosen, this is no longer it. */
  function toggleMusic(slotIndex: number) {
    setSelectedMixId(null);
    setPausedSlots((prev) => prev.filter((i) => i !== slotIndex));
    if (!isLoaded(slotIndex)) {
      setQueuedSlots((prev) =>
        prev.includes(slotIndex) ? prev.filter((i) => i !== slotIndex) : [...prev, slotIndex]
      );
    } else if (isSounding(slotIndex)) pauseMusic(slotIndex);
    else startMusic(slotIndex);
  }

  /** Loads a failed track again and plays it from where it broke off. */
  async function retryMusic(slotIndex: number) {
    const slot = scene?.musicSlots.find((s) => s.slotIndex === slotIndex);
    if (!slot?.audioFileId) return;
    const trackId = musicTrackId(slotIndex);
    const position = tracks[trackId] ? getPosition(trackId) : 0;
    await loadMusicAudio(slotIndex, slot.audioFileId, slot.volume, slot.loop, true);
    if (position > 0 && getTrackSource(trackId)) seek(trackId, position);
    setQueuedSlots((prev) => [...prev, slotIndex]);
  }

  /* ---- mixes ---- */

  /** The desk as it stands. While everything is paused, that is what would resume. */
  function currentMix(): MixSnapshot {
    const slots = scene?.musicSlots.filter((s) => s.audioFileId) ?? [];
    const sounding = slots.filter(
      (s) => isSounding(s.slotIndex) || queuedSlots.includes(s.slotIndex)
    );
    const active =
      sounding.length > 0 ? sounding : slots.filter((s) => pausedSlots.includes(s.slotIndex));
    return {
      groupVolumes: Object.fromEntries(
        MUSIC_BUSES.map((bus) => [bus.id, groups[bus.id]?.volume ?? 1])
      ),
      slotVolumes: Object.fromEntries(
        slots.map((s) => [
          String(s.slotIndex),
          tracks[musicTrackId(s.slotIndex)]?.volume ?? s.volume,
        ])
      ),
      activeTracks: Object.fromEntries(active.map((s) => [String(s.slotIndex), s.audioFileId!])),
    };
  }

  /**
   * Takes the desk to a mix over the chosen fade. `slots` is the scene as the
   * mix knew it, which only differs while Avbryt is putting one back.
   */
  function goToMix(mix: MixSnapshot, slots = scene?.musicSlots ?? []) {
    const { activeTracks } = mix;
    const wanted = slots
      .filter((slot) => slot.audioFileId)
      .map((slot) => {
        const known = mix.slotVolumes[slot.slotIndex];
        // Another file has the slot by now: neither its level nor its playing
        // is anything this mix says something about, and it isn't in it.
        const replaced =
          activeTracks?.[slot.slotIndex] !== undefined &&
          activeTracks[slot.slotIndex] !== slot.audioFileId;
        return {
          slotIndex: slot.slotIndex,
          volume: replaced || known === undefined ? slot.volume : known,
          active:
            activeTracks === null ? null : activeTracks[slot.slotIndex] === slot.audioFileId,
        };
      });

    if (wanted.some((w) => w.active)) handOverFromPreviousScene();
    applyMix(
      {
        groupVolumes: mix.groupVolumes,
        tracks: wanted
          .filter((w) => isLoaded(w.slotIndex))
          .map((w) => ({
            id: musicTrackId(w.slotIndex),
            volume: w.volume,
            active: w.active,
          })),
      },
      fadeDurationMs ?? 0
    );
    if (activeTracks !== null) {
      setPausedSlots([]);
      setQueuedSlots(
        wanted.filter((w) => w.active && !isLoaded(w.slotIndex)).map((w) => w.slotIndex)
      );
    }
    for (const w of wanted) storeMusicVolume(w.slotIndex, w.volume);
  }

  function applyPreset(preset: MixPreset) {
    if (preset.id !== selectedMixId) {
      const past: PastMix = { mix: currentMix(), selectedMixId };
      setHistory((prev) => [...prev, past].slice(-MAX_UNDO));
    }
    goToMix(preset);
    setSelectedMixId(preset.id);
    if (draft && preset.position) {
      setDraft({
        ...draft,
        mix: { position: preset.position, name: preset.name, presetId: preset.id },
      });
    }
  }

  /** Its key: plays the mix, or stops it if it is what is playing. */
  function pressPreset(preset: MixPreset) {
    // A mix that only sets levels started nothing, so it has nothing to stop.
    if (preset.id === selectedMixId && preset.activeTracks && pauseEverything()) {
      setSelectedMixId(null);
    } else applyPreset(preset);
  }

  function undoMix() {
    const past = history.at(-1);
    if (!past) return;
    setHistory(history.slice(0, -1));
    goToMix(past.mix);
    setSelectedMixId(past.selectedMixId);
  }

  async function sendMix(
    mix: { name: string; position?: number | null },
    presetId: string | null,
    desk = currentMix()
  ): Promise<{ preset: MixPreset } | { error: string }> {
    const res = await fetch(
      `/api/scenes/${sceneId}/mix-presets${presetId ? `/${presetId}` : ""}`,
      {
        method: presetId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...mix, masterVolume, ...desk }),
      }
    ).catch(() => null);
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      return { error: body?.error ?? "Mixen kunde inte sparas." };
    }
    return (await res.json()) as { preset: MixPreset };
  }

  /**
   * Saves the chosen tracks as a new mix on an empty key, or over `preset`.
   * Files from the library get a free slot each first, since a mix can only
   * name what is on the desk. Resolves to an error message, or null on success.
   */
  async function saveMix(
    name: string,
    choice: MixChoice,
    position: number | null,
    preset?: MixPreset
  ): Promise<string | null> {
    const slots = scene?.musicSlots ?? [];
    const desk = currentMix();
    const sounding = Object.keys(desk.activeTracks ?? {});
    const activeTracks: Record<string, string> = {};
    for (const slot of slots) {
      if (slot.audioFileId && choice.slots.includes(slot.slotIndex)) {
        activeTracks[slot.slotIndex] = slot.audioFileId;
      }
    }

    const slotVolumes = { ...choice.levels };
    const free = slots.filter((slot) => !slot.audioFileId);
    for (const audioFileId of choice.files) {
      // There already if an earlier try got this far and then failed.
      let slot = slots.find((s) => s.audioFileId === audioFileId);
      if (!slot) {
        slot = free.shift();
        if (!slot) return "Alla platser i mixern är upptagna.";
        const placed = await patchMusicSlot(slot.slotIndex, { audioFileId, name: null });
        if (!placed.ok) return "Spåret kunde inte läggas i mixern. Försök igen.";
      }
      activeTracks[slot.slotIndex] = audioFileId;
      slotVolumes[slot.slotIndex] = slot.volume;
    }

    const chosen = Object.keys(activeTracks);
    const result = await sendMix(
      // Where an existing mix sits is changed on its own, maybe this very moment.
      preset ? { name } : { name, position },
      preset?.id ?? null,
      {
        groupVolumes: preset && !choice.fromDesk ? preset.groupVolumes : desk.groupVolumes,
        slotVolumes,
        // An older mix stays one that only sets levels until it is given tracks.
        activeTracks: preset?.activeTracks === null && chosen.length === 0 ? null : activeTracks,
      }
    );
    if ("error" in result) return result.error;
    const saved = result.preset;
    setMixPresets((prev) =>
      preset
        ? prev.map((p) => (p.id === saved.id ? { ...saved, position: p.position } : p))
        : [...prev, saved]
    );
    // Only the mix being heard is the chosen one. Any other waits for its key,
    // rather than changing the music because it was saved.
    const heard =
      chosen.length === sounding.length &&
      chosen.every((i) => sounding.includes(i)) &&
      (choice.fromDesk || selectedMixId === saved.id);
    if (heard) setSelectedMixId(saved.id);
    else {
      if (selectedMixId === saved.id) setSelectedMixId(null);
      notify(`${name} sparades. Tryck på mixen för att spela den.`);
    }
    return null;
  }

  /** Trades two keys' mixes; a key with nothing on it just gives up its place. */
  async function swapMixes(from: number, to: number) {
    const trade = () =>
      setMixPresets((prev) =>
        prev.map((p) =>
          p.position === from || p.position === to ? { ...p, position: from + to - p.position } : p
        )
      );
    trade();
    // One at a time with the other writes, so quick moves land in order.
    const res = await queueMusicWrite(() =>
      fetch(`/api/scenes/${sceneId}/mix-presets/swap`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from, to }),
      }).catch(() => null)
    );
    if (res?.ok) return;
    notify("Mixen kunde inte flyttas.", { tone: "danger" });
    // More may have moved since; the server knows where everything is.
    const stored = await fetch(`/api/scenes/${sceneId}/mix-presets`).catch(() => null);
    if (stored?.ok) setMixPresets((await stored.json()).presets);
    else trade();
  }

  /** Gives a mix that has no key one of the free ones. */
  async function placePreset(preset: MixPreset, position: number) {
    const res = await fetch(`/api/scenes/${sceneId}/mix-presets/${preset.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ position }),
    }).catch(() => null);
    if (!res?.ok) return notify("Mixen kunde inte flyttas.", { tone: "danger" });
    setMixPresets((prev) => prev.map((p) => (p.id === preset.id ? { ...p, position } : p)));
  }

  /* ---- transport ---- */

  /** Pauses the music over the chosen fade. False when there was none to pause. */
  function pauseEverything(): boolean {
    const sounding = (scene?.musicSlots ?? [])
      .filter((s) => s.audioFileId)
      .map((s) => s.slotIndex)
      .filter(isSounding);
    if (sounding.length === 0 && queuedSlots.length === 0) return false;
    setPausedSlots([...sounding, ...queuedSlots]);
    setQueuedSlots([]);
    for (const slotIndex of sounding) pauseMusic(slotIndex);
    return true;
  }

  function togglePlayback() {
    if (pauseEverything()) return;
    const slots = scene?.musicSlots.filter((s) => s.audioFileId).map((s) => s.slotIndex) ?? [];
    const resume = pausedSlots.length > 0 ? pausedSlots : null;
    const selected = mixPresets.find((p) => p.id === selectedMixId);
    if (!resume && selected?.activeTracks && Object.keys(selected.activeTracks).length > 0) {
      goToMix(selected);
      return;
    }
    setPausedSlots([]);
    const start = resume ?? slots;
    for (const slotIndex of start) if (isLoaded(slotIndex)) startMusic(slotIndex);
    setQueuedSlots(start.filter((i) => musicLoadState[i]?.status === "loading"));
  }

  /** Everything silent at once and wound back, looping pads included. */
  function stopEverything() {
    stopAll();
    handOverFromPreviousScene();
    setPausedSlots([]);
    setQueuedSlots([]);
  }

  /* ---- Förbered ---- */

  function startDraft() {
    if (!scene) return;
    // What was changed before this belongs to the scene, not to the draft.
    settleMusicTimers("run");
    dismiss();
    draftOpsRef.current = [];
    const selected = mixPresets.find((p) => p.id === selectedMixId);
    setDraft({
      mix: selected?.position
        ? { position: selected.position, name: selected.name, presetId: selected.id }
        : null,
      saving: false,
      before: {
        musicSlots: scene.musicSlots,
        presets: mixPresets,
        favorites,
        history,
        selectedMixId,
        mix: currentMix(),
      },
    });
  }

  function cancelDraft() {
    if (!draft || !scene) return;
    const { before } = draft;
    settleMusicTimers("drop");
    dismiss();
    // Moves are taken back one by one, so a playing track goes home playing.
    for (const op of draftOpsRef.current.toReversed()) {
      if (op.kind === "swap") applyMusicSwap(op.from, op.to);
    }
    draftOpsRef.current = [];
    setDraft(null);

    setScene((prev) => (prev ? { ...prev, musicSlots: before.musicSlots } : prev));
    setMixPresets(before.presets);
    setFavorites(before.favorites);
    for (const slot of before.musicSlots) {
      const trackId = musicTrackId(slot.slotIndex);
      if (getTrackSource(trackId) === slot.audioFileId && slot.audioFileId) {
        setLoop(trackId, slot.loop);
      }
    }
    restoreAfterCancel.current = before.mix;
    setHistory(before.history);
    setSelectedMixId(before.selectedMixId);
  }

  /**
   * Levels and playing are put back a render later: moves that were undone have
   * to have reached the state goToMix reads before it can tell which tracks are
   * loaded where.
   */
  const restoreAfterCancel = useRef<MixSnapshot | null>(null);
  useEffect(() => {
    const mix = restoreAfterCancel.current;
    if (!mix || draft) return;
    restoreAfterCancel.current = null;
    goToMix(mix);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per cancelled draft
  }, [draft]);

  async function saveDraft() {
    if (!draft || draft.saving) return;
    settleMusicTimers("run");
    dismiss();
    setDraft({ ...draft, saving: true });
    const giveUp = (message: string) => {
      // Still in Förbered, with what remains to send; Spara picks up from there.
      if (draftRef.current) setDraft({ ...draftRef.current, saving: false });
      notify(message, { tone: "danger" });
    };

    // In order, and each dropped only once it has landed.
    while (draftOpsRef.current.length > 0) {
      const op = draftOpsRef.current[0]!;
      const result =
        op.kind === "swap"
          ? { ok: await queueMusicWrite(() => sendSwap(op.from, op.to)), error: undefined }
          : await queueMusicWrite(() =>
              sendMusicSlotPatch(op.slotIndex, { ...op.body }, swapCountRef.current)
            );
      if (!result.ok) {
        return giveUp("Ändringarna kunde inte sparas. Försök igen.");
      }
      draftOpsRef.current.shift();
    }

    const mix = draftRef.current?.mix;
    if (mix) {
      const result = await sendMix(
        { name: mix.name.trim() || "Namnlös mix", position: mix.position },
        mix.presetId
      );
      if ("error" in result) return giveUp(result.error);
      const { preset } = result;
      setMixPresets((prev) =>
        prev.some((p) => p.id === preset.id)
          ? prev.map((p) => (p.id === preset.id ? preset : p))
          : [...prev, preset]
      );
      // Known from here on, should the favourites below fail and Spara run again.
      setDraft({ ...draftRef.current!, mix: { ...mix, presetId: preset.id } });
      setSelectedMixId(preset.id);
    }

    if (favorites !== draft.before.favorites && !(await sendFavorites(favorites))) {
      return giveUp("Favoriterna kunde inte sparas. Försök igen.");
    }
    setDraft(null);
    notify(mix ? `${mix.name.trim() || "Namnlös mix"} sparades.` : "Ändringarna sparades.");
  }

  /** Refuses to leave while a draft would be lost. True when it is fine to go. */
  function mayLeave(): boolean {
    if (!draftRef.current) return true;
    notify("Spara eller avbryt innan du lämnar scenen.");
    return false;
  }

  function onLeave(event: MouseEvent) {
    if (!mayLeave()) event.preventDefault();
  }

  const preparing = draft !== null;
  useEffect(() => {
    if (!preparing) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [preparing]);

  /* ---- favourites ---- */

  async function sendFavorites(rows: OneShotFavorite[]): Promise<boolean> {
    const res = await fetch("/api/oneshot-favorites", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favorites: rows }),
    }).catch(() => null);
    return res?.ok ?? false;
  }

  function setFavorite(position: number, pad: { setId: string; slotIndex: number } | null) {
    const previous = favorites;
    const next = favorites.filter((f) => f.position !== position);
    if (pad) next.push({ position, ...pad });
    setFavorites(next);
    if (draftRef.current) return;
    void sendFavorites(next).then((ok) => {
      if (ok) return;
      setFavorites(previous);
      notify("Favoriten kunde inte sparas.", { tone: "danger" });
    });
  }

  function handleOneShotVolume(setId: string, slotIndex: number, volume: number) {
    const trackId = oneshotTrackId(setId, slotIndex);
    const previous = findOneShotSlot(oneShotSets, setId, slotIndex)?.volume;
    if (oneShots[trackId]) setOneShotVolume(trackId, volume);
    setOneShotSets((prev) => {
      const slot = findOneShotSlot(prev, setId, slotIndex);
      return slot ? replaceOneShotSlot(prev, { ...slot, volume }) : prev;
    });
    schedulePersist(`oneshot-volume-${trackId}`, () =>
      persist(
        () => patchOneShotSlot(setId, slotIndex, { volume }),
        () => {
          if (previous === undefined) return;
          setOneShotSets((prev) => {
            const slot = findOneShotSlot(prev, setId, slotIndex);
            return slot ? replaceOneShotSlot(prev, { ...slot, volume: previous }) : prev;
          });
        },
        `Volymen för one-shot ${slotIndex} kunde inte sparas.`
      )
    );
  }

  /**
   * A looping pad plays until it is pressed again. The engine is told first so
   * a sound already in flight starts (or stops) repeating immediately, rather
   * than only from the next press.
   */
  function handleOneShotLoop(setId: string, slotIndex: number, loop: boolean) {
    const trackId = oneshotTrackId(setId, slotIndex);
    if (oneShots[trackId]) setOneShotLoop(trackId, loop);
    setOneShotSets((prev) => {
      const slot = findOneShotSlot(prev, setId, slotIndex);
      return slot ? replaceOneShotSlot(prev, { ...slot, loop }) : prev;
    });
    persist(
      () => patchOneShotSlot(setId, slotIndex, { loop }),
      () => {
        if (oneShots[trackId]) setOneShotLoop(trackId, !loop);
        setOneShotSets((prev) => {
          const slot = findOneShotSlot(prev, setId, slotIndex);
          return slot ? replaceOneShotSlot(prev, { ...slot, loop: !loop }) : prev;
        });
      },
      `Loopinställningen för one-shot ${slotIndex} kunde inte sparas.`
    );
  }

  async function renameScene(name: string) {
    const previous = scene?.name;
    if (previous === undefined || name === previous) return;
    setScene((prev) => (prev ? { ...prev, name } : prev));
    const res = await fetch(`/api/scenes/${sceneId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }).catch(() => null);
    if (!res?.ok) setScene((prev) => (prev ? { ...prev, name: previous } : prev));
  }

  function setOneShotIcon(setId: string, slotIndex: number, icon: string | null) {
    const previous = findOneShotSlot(oneShotSets, setId, slotIndex)?.icon ?? null;
    const apply = (value: string | null) =>
      setOneShotSets((prev) => {
        const slot = findOneShotSlot(prev, setId, slotIndex);
        return slot ? replaceOneShotSlot(prev, { ...slot, icon: value }) : prev;
      });
    apply(icon);
    persist(
      () => patchOneShotSlot(setId, slotIndex, { icon }),
      () => apply(previous),
      "Symbolen kunde inte sparas."
    );
  }

  /** Moves the scene between campaigns, which is what its tab bar follows. */
  async function setSceneCampaign(campaignId: string | null) {
    const previous = scene?.campaignId;
    if (previous === undefined || campaignId === previous) return;
    setScene((prev) => (prev ? { ...prev, campaignId } : prev));
    if (campaignId) writeActiveCampaignId(campaignId);
    const res = await fetch(`/api/scenes/${sceneId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ campaignId }),
    }).catch(() => null);
    if (!res?.ok) {
      setScene((prev) => (prev ? { ...prev, campaignId: previous } : prev));
      if (previous) writeActiveCampaignId(previous);
    }
  }

  /**
   * Back to a neutral desk: silence first, then every fader to its default.
   * Slots already sitting at the default are left alone rather than PATCHed
   * back to the value they already hold.
   */
  function resetAudio() {
    if (!scene) return;

    stopEverything();
    setSelectedMixId(null);

    setMasterVolume(DEFAULT_BUS_VOLUME);
    for (const groupId of ["left", "right", ONESHOT_GROUP_ID]) {
      setGroupVolume(groupId, DEFAULT_BUS_VOLUME);
    }

    for (const slot of scene.musicSlots) {
      if (slot.volume !== DEFAULT_SLOT_VOLUME) {
        handleMusicVolume(slot.slotIndex, DEFAULT_SLOT_VOLUME);
      }
    }
    for (const set of oneShotSets) {
      for (const slot of set.slots) {
        if (slot.volume !== DEFAULT_SLOT_VOLUME) {
          handleOneShotVolume(set.id, slot.slotIndex, DEFAULT_SLOT_VOLUME);
        }
      }
    }
  }

  async function deleteScene() {
    setDeletingScene(true);
    const res = await fetch(`/api/scenes/${sceneId}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      setDeletingScene(false);
      return;
    }
    // "/" checks that the remembered scene still exists, but leaving a pointer
    // to something we just deleted would only cost it a lookup to find out.
    document.cookie = `${LAST_SCENE_COOKIE}=; path=/; max-age=0; samesite=lax`;
    router.push("/scenes");
  }

  function handleOneShotName(setId: string, slotIndex: number, name: string | null) {
    const previous = findOneShotSlot(oneShotSets, setId, slotIndex)?.name ?? null;
    setOneShotSets((prev) => {
      const slot = findOneShotSlot(prev, setId, slotIndex);
      return slot ? replaceOneShotSlot(prev, { ...slot, name }) : prev;
    });
    persist(
      () => patchOneShotSlot(setId, slotIndex, { name }),
      () =>
        setOneShotSets((prev) => {
          const slot = findOneShotSlot(prev, setId, slotIndex);
          return slot ? replaceOneShotSlot(prev, { ...slot, name: previous }) : prev;
        }),
      "Namnet kunde inte sparas."
    );
  }

  function selectSet(setId: string | null) {
    setStoredSetId(setId);
    setPage(0);
    setShowFavorites(false);
  }

  async function createOneShotSet() {
    setCreatingSet(true);
    try {
      // Beside the one it was made from, which is where the user is looking.
      const groupName = activeSet?.groupName ?? null;
      const res = await fetch("/api/oneshot-sets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: `Set ${oneShotSets.length + 1}`, groupName }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        notify(body?.error ?? "Kunde inte skapa setet", { tone: "danger" });
        return;
      }
      const { set }: { set: OneShotSet } = await res.json();
      setOneShotSets((prev) => [...prev, set]);
      // A new, empty set is only worth making if you land in it.
      selectSet(set.id);
      setSheet({ kind: "set" });
    } catch {
      notify("Kunde inte skapa setet", { tone: "danger" });
    } finally {
      setCreatingSet(false);
    }
  }

  function renameOneShotSet(setId: string, name: string) {
    const previous = oneShotSets.find((s) => s.id === setId)?.name;
    if (previous === undefined || name === previous) return;
    const apply = (value: string) =>
      setOneShotSets((prev) => prev.map((s) => (s.id === setId ? { ...s, name: value } : s)));
    apply(name);
    persist(
      async () => {
        const res = await fetch(`/api/oneshot-sets/${setId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name }),
        }).catch(() => null);
        return { ok: res?.ok ?? false };
      },
      () => apply(previous),
      "Namnet på setet kunde inte sparas."
    );
  }

  /** Files the set under a group — or, with null, back under "Utan grupp". */
  function setOneShotSetGroup(setId: string, groupName: string | null) {
    const previous = oneShotSets.find((s) => s.id === setId)?.groupName;
    if (previous === undefined || groupName === previous) return;
    const apply = (value: string | null) =>
      setOneShotSets((prev) => prev.map((s) => (s.id === setId ? { ...s, groupName: value } : s)));
    apply(groupName);
    persist(
      async () => {
        const res = await fetch(`/api/oneshot-sets/${setId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ groupName }),
        }).catch(() => null);
        return { ok: res?.ok ?? false };
      },
      () => apply(previous),
      "Gruppen kunde inte sparas."
    );
  }

  /**
   * Deleting a set throws away up to twenty assignments at once — and the set is
   * shared, so it goes from every scene that used it. Hence the confirm: unlike
   * a single pad there is no undo that could put the whole bank back.
   */
  async function deleteOneShotSet(setId: string) {
    const set = oneShotSets.find((s) => s.id === setId);
    if (!set) return;
    const filled = set.slots.filter((slot) => slot.audioFileId).length;
    const confirmed = window.confirm(
      filled > 0
        ? `Radera "${set.name}" med ${filled} ljud? Setet försvinner från alla scener.`
        : `Radera "${set.name}"?`
    );
    if (!confirmed) return;

    const res = await fetch(`/api/oneshot-sets/${setId}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      notify(body?.error ?? "Kunde inte radera setet", { tone: "danger" });
      return;
    }
    setOneShotSets((prev) => prev.filter((s) => s.id !== setId));
    // The server drops favourites that pointed into it.
    setFavorites((prev) => prev.filter((f) => f.setId !== setId));
    setSheet(null);
    if (storedSetId === setId) selectSet(null);
  }

  async function deleteMixPreset(presetId: string) {
    const res = await fetch(`/api/scenes/${sceneId}/mix-presets/${presetId}`, {
      method: "DELETE",
    }).catch(() => null);
    if (!res?.ok) return notify("Mixen kunde inte tas bort.", { tone: "danger" });
    setMixPresets((prev) => prev.filter((p) => p.id !== presetId));
    if (selectedMixId === presetId) setSelectedMixId(null);
  }

  const trackActions = useStableActions({
    toggle: toggleMusic,
    retry: (slotIndex: number) => void retryMusic(slotIndex),
    open: (slotIndex: number) => setSheet({ kind: "track", slotIndex }),
    add: (slotIndex: number) => setSheet({ kind: "addTrack", slotIndex }),
    seek: (slotIndex: number, seconds: number) => seek(musicTrackId(slotIndex), seconds),
    levelLive: (slotIndex: number, volume: number) => {
      const trackId = musicTrackId(slotIndex);
      if (tracks[trackId]) setVolume(trackId, volume, true);
    },
    level: (slotIndex: number, volume: number) => {
      setSelectedMixId(null);
      handleMusicVolume(slotIndex, volume);
    },
    dragStart: slotDrag.start,
    nudge: nudgeMusicSlot,
  });

  const padActions = useStableActions({
    press: (setId: string, slotIndex: number) => {
      const trackId = oneshotTrackId(setId, slotIndex);
      const pad = oneShots[trackId];
      if (!pad) return;
      if (pad.activeCount > 0 && (pad.loop || pad.duration > LONG_PAD_SECONDS)) {
        stopOneShot(trackId);
      } else triggerOneShot(trackId);
    },
    retry: (setId: string, slotIndex: number) => {
      const slot = findOneShotSlot(oneShotSets, setId, slotIndex);
      if (!slot?.audioFileId) return;
      void loadOneshotAudio(setId, slotIndex, slot.audioFileId, slot.volume, slot.loop);
    },
  });

  const shortcuts = useStableActions({
    key: (event: KeyboardEvent) => {
      if (!scene || sheet || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input[type=text], input[type=number], select, textarea, dialog, .ly-menu")) return;
      if (event.key === " ") {
        // On a button the space bar already means "press this".
        if (target?.closest("button, a")) return;
        event.preventDefault();
        togglePlayback();
      } else if (event.key === "?") {
        event.preventDefault();
        setSheet({ kind: "tools" });
      } else if (/^[1-5]$/.test(event.key)) {
        const preset = mixPresets.find((p) => p.position === Number(event.key));
        if (preset) pressPreset(preset);
      }
    },
  });
  useEffect(() => {
    window.addEventListener("keydown", shortcuts.key);
    return () => window.removeEventListener("keydown", shortcuts.key);
  }, [shortcuts]);

  const favoriteScenes = nav.scenes.filter(
    (s) => s.favorite && (activeCampaignId === null || s.campaignId === activeCampaignId)
  );
  const sceneName = scene?.name ?? nav.scenes.find((s) => s.id === sceneId)?.name ?? "";
  // The scene being shown always has a tab, a favourite or not.
  const tabs = favoriteScenes.some((s) => s.id === sceneId)
    ? favoriteScenes.map((s) => (s.id === sceneId ? { ...s, name: sceneName } : s))
    : sceneName
      ? [
          { id: sceneId, name: sceneName, favorite: false, campaignId: sceneCampaignId ?? null },
          ...favoriteScenes,
        ]
      : favoriteScenes;
  const closeSheet = () => setSheet(null);
  const openPath = (path: string) => {
    if (mayLeave()) router.push(path);
  };
  const sceneChoices = {
    campaigns: nav.campaigns,
    activeCampaignId,
    onSelectCampaign: (campaignId: string | null) => {
      setActiveCampaignId(campaignId);
      writeActiveCampaignId(campaignId);
    },
    sceneId,
  };

  const header = (
    <PlayerHeader
      sceneId={sceneId}
      sceneName={sceneName}
      tabs={tabs}
      campaignName={nav.campaigns.find((c) => c.id === activeCampaignId)?.name ?? "Alla kampanjer"}
      preparing={preparing}
      saving={draft?.saving ?? false}
      onPrepare={scene ? () => (draft ? void saveDraft() : startDraft()) : undefined}
      campaignMenu={(close) => (
        <SceneChoices
          {...sceneChoices}
          onSelectCampaign={(campaignId) => {
            sceneChoices.onSelectCampaign(campaignId);
            close();
          }}
          scenesTitle="Fler scener"
          // The rest are one tap away already, in the tabs right below.
          scenes={nav.scenes.filter((s) => !tabs.some((tab) => tab.id === s.id))}
          onOpenScene={(path) => {
            close();
            openPath(path);
          }}
          onClose={close}
        />
      )}
      onOpenScenes={() => setSheet({ kind: "scenes" })}
      onOpenHelp={scene ? () => setSheet({ kind: "tools" }) : undefined}
      onLeave={onLeave}
    />
  );

  const scenesSheet = sheet?.kind === "scenes" && (
    <ScenesSheet
      {...sceneChoices}
      scenesTitle="Scener"
      emptyText="Inga scener i den här kampanjen än."
      scenes={nav.scenes}
      onOpenScene={(path) => {
        closeSheet();
        openPath(path);
      }}
      onClose={closeSheet}
    />
  );

  if (!scene) {
    return (
      <div className="ly-player">
        {header}
        <div className="ly-status" role="status">
          {loading ? (
            <p>Laddar scen…</p>
          ) : notFound ? (
            <>
              <p>Scenen hittades inte.</p>
              <Link href="/scenes" className="ly-row" style={{ width: "auto" }}>
                <span>Tillbaka till scener</span>
              </Link>
            </>
          ) : (
            <>
              <p>{loadError ?? "Kunde inte ladda scenen"}</p>
              <button
                type="button"
                className="ly-row"
                style={{ width: "auto" }}
                onClick={() => {
                  setLoading(true);
                  void fetchAll();
                }}
              >
                <Glyph name="RotateCw" size={18} />
                <span>Försök igen</span>
              </button>
            </>
          )}
        </div>
        {scenesSheet}
      </div>
    );
  }

  const trackName = (slot: MusicSlot) => {
    const file = slot.audioFileId ? audioFilesById.get(slot.audioFileId) : undefined;
    return slot.name ?? (file ? stripExtension(file.filename) : "Okänd fil");
  };
  const filledSlots = scene.musicSlots.filter((s) => s.audioFileId);
  const playingTracks: PlayingTrack[] = filledSlots
    .filter((s) => isSounding(s.slotIndex))
    .map((s) => ({
      slotIndex: s.slotIndex,
      trackId: musicTrackId(s.slotIndex),
      fileId: s.audioFileId!,
      name: trackName(s),
      duration: tracks[musicTrackId(s.slotIndex)]!.duration,
    }));
  const buses = MUSIC_BUSES.map((bus, i) => {
    const slots = scene.musicSlots.slice(i * MUSIC_COLUMN_SIZE, (i + 1) * MUSIC_COLUMN_SIZE);
    return {
      ...bus,
      slots,
      volume: groups[bus.id]?.volume ?? 1,
      looping: slots.length > 0 && slots.every((s) => s.loop),
    };
  });

  const setSlots = activeSet?.slots ?? [];
  // Counted to the last sound in use. Förbered adds the free slot after it, so
  // there is somewhere to put the next one.
  const lastFilled = setSlots.findLastIndex((s) => s.audioFileId);
  const pageCount = Math.max(
    1,
    Math.ceil(Math.min(setSlots.length, lastFilled + (preparing ? 2 : 1)) / PADS_PER_PAGE)
  );
  const shownPage = Math.min(page, pageCount - 1);
  const pagePads = setSlots.slice(shownPage * PADS_PER_PAGE, (shownPage + 1) * PADS_PER_PAGE);
  const oneShotVolume = groups[ONESHOT_GROUP_ID]?.volume ?? 1;

  function renderPad(slot: OneShotSlot, onEdit?: () => void) {
    const trackId = oneshotTrackId(slot.setId, slot.slotIndex);
    const pad = oneShots[trackId];
    const load = oneshotLoadState[trackId]?.status;
    return (
      <OneShotKey
        key={trackId}
        setId={slot.setId}
        slotIndex={slot.slotIndex}
        name={padName(slot, audioFilesById)}
        icon={slot.icon}
        loop={slot.loop}
        lit={Boolean(
          pad && pad.activeCount > 0 && (slot.loop || pad.duration > LONG_PAD_SECONDS)
        )}
        status={load === "loaded" ? "ready" : load === "error" ? "error" : "loading"}
        actions={padActions}
        onEdit={onEdit}
      />
    );
  }

  function revealTrack(slotIndex: number) {
    setShownBus(musicGroupId(slotIndex) === "left" ? "left" : "right");
    // After the bus has been switched, on a phone.
    requestAnimationFrame(() =>
      document
        .querySelector(`[${SLOT_ATTRIBUTE}="${slotIndex}"]`)
        ?.scrollIntoView({ block: "nearest" })
    );
  }

  function renderSheet() {
    if (!sheet || !scene) return null;
    switch (sheet.kind) {
      case "scenes":
        return scenesSheet;
      case "fade":
        return (
          <FadeSheet
            options={[null, ...FADE_DURATIONS_MS]}
            value={fadeDurationMs}
            onChange={setFadeDurationMs}
            onClose={closeSheet}
          />
        );
      case "addTrack": {
        const { slotIndex } = sheet;
        return (
          <Sheet title="Lägg till spår" onClose={closeSheet}>
            <SoundPicker
              category="music"
              files={audioFiles}
              collections={collections}
              busy={musicAssigning[slotIndex] ?? false}
              onUploaded={addUploadedFile}
              onPick={(audioFileId) => {
                void assignMusicSlot(slotIndex, audioFileId);
                closeSheet();
              }}
            />
          </Sheet>
        );
      }
      case "track": {
        const { slotIndex } = sheet;
        const slot = scene.musicSlots.find((s) => s.slotIndex === slotIndex);
        if (!slot?.audioFileId) return null;
        const trackId = musicTrackId(slotIndex);
        const track = tracks[trackId];
        const file = audioFilesById.get(slot.audioFileId);
        const row = (slotIndex - 1) % MUSIC_COLUMN_SIZE;
        const inA = slotIndex <= MUSIC_COLUMN_SIZE;
        const moveTo = (target: number) => () => {
          void swapMusicSlots(slotIndex, target);
          setSheet({ kind: "track", slotIndex: target });
        };
        const across = inA ? slotIndex + MUSIC_COLUMN_SIZE : slotIndex - MUSIC_COLUMN_SIZE;
        const can = (target: number) => canSwapMusicSlots(slotIndex, target);
        return (
          <TrackSheet
            // Following a moved track must not keep the last slot's playhead.
            key={slotIndex}
            trackId={trackId}
            name={trackName(slot)}
            fallbackName={file ? stripExtension(file.filename) : "Okänd fil"}
            ready={isLoaded(slotIndex) && Boolean(track)}
            playing={isSounding(slotIndex)}
            duration={track?.duration ?? 0}
            loop={track?.loop ?? slot.loop}
            muted={track?.muted ?? false}
            getPosition={getPosition}
            onSeek={(seconds) => seek(trackId, seconds)}
            onPlayFromStart={() => {
              seek(trackId, 0);
              if (!isSounding(slotIndex)) toggleMusic(slotIndex);
            }}
            onStop={() => {
              setSelectedMixId(null);
              setPausedSlots((prev) => prev.filter((i) => i !== slotIndex));
              stopMusic(slotIndex);
            }}
            onRename={(name) => {
              if (name !== slot.name) handleMusicName(slotIndex, name);
            }}
            onLoop={(loop) => handleMusicLoop(slotIndex, loop)}
            onMute={(muted) => handleMusicMute(slotIndex, muted)}
            moves={[
              { label: "Upp", run: row > 0 && can(slotIndex - 1) ? moveTo(slotIndex - 1) : null },
              {
                label: "Ner",
                run:
                  row < MUSIC_COLUMN_SIZE - 1 && can(slotIndex + 1) ? moveTo(slotIndex + 1) : null,
              },
              { label: `Till buss ${inA ? "B" : "A"}`, run: can(across) ? moveTo(across) : null },
            ]}
            onClear={() => {
              void clearMusicSlot(slotIndex);
              closeSheet();
            }}
            onClose={closeSheet}
          />
        );
      }
      case "saveMix":
      case "editMix": {
        const editing = sheet.kind === "editMix";
        const preset = editing ? mixPresets.find((p) => p.id === sheet.presetId) : undefined;
        if (editing && !preset) return null;
        const position = editing ? (preset?.position ?? null) : sheet.position;
        const inMix = preset ? preset.activeTracks : currentMix().activeTracks;
        return (
          <MixSheet
            title={preset ? "Redigera snabbmix" : `Ny snabbmix på plats ${position}`}
            preset={preset}
            takenPositions={mixPresets.flatMap((p) => p.position ?? [])}
            onMove={(to) => {
              if (!preset) return;
              if (preset.position) void swapMixes(preset.position, to);
              else void placePreset(preset, to);
            }}
            onDelete={() => {
              if (!preset) return;
              closeSheet();
              void deleteMixPreset(preset.id);
            }}
            buses={buses.map((bus) => ({
              title: `Musikbuss ${bus.letter}`,
              tracks: bus.slots.flatMap((slot) =>
                slot.audioFileId
                  ? {
                      slotIndex: slot.slotIndex,
                      fileId: slot.audioFileId,
                      name: trackName(slot),
                      volume: tracks[musicTrackId(slot.slotIndex)]?.volume ?? slot.volume,
                    }
                  : []
              ),
            }))}
            // A slot given another file since is no longer part of the mix.
            initialSlots={scene.musicSlots
              .filter((slot) => slot.audioFileId && inMix?.[slot.slotIndex] === slot.audioFileId)
              .map((slot) => slot.slotIndex)}
            freeSlots={scene.musicSlots.filter((slot) => !slot.audioFileId).length}
            files={audioFiles}
            collections={collections}
            onUploaded={addUploadedFile}
            onSave={(name, choice) => saveMix(name, choice, position, preset)}
            onClose={closeSheet}
          />
        );
      }
      case "draftMix":
        if (!draft) return null;
        return (
          <DraftMixSheet
            keys={MIX_POSITIONS.map((position) => ({
              position,
              name: mixPresets.find((p) => p.position === position)?.name ?? null,
            }))}
            mix={draft.mix}
            onChoose={(position) => {
              const preset = mixPresets.find((p) => p.position === position);
              if (preset) applyPreset(preset);
              else setDraft({ ...draft, mix: { position, name: "", presetId: null } });
            }}
            onRename={(name) => {
              if (draft.mix) setDraft({ ...draft, mix: { ...draft.mix, name } });
            }}
            onClose={closeSheet}
          />
        );
      case "set":
        if (!activeSet) return null;
        return (
          <SetEditorSheet
            set={activeSet}
            files={audioFilesById}
            onOpenPad={(slotIndex) => setSheet({ kind: "pad", setId: activeSet.id, slotIndex })}
            onRename={(name) => renameOneShotSet(activeSet.id, name)}
            onGroup={(groupName) => setOneShotSetGroup(activeSet.id, groupName)}
            onDelete={() => void deleteOneShotSet(activeSet.id)}
            onClose={closeSheet}
          />
        );
      case "pad": {
        const { setId, slotIndex } = sheet;
        const slot = findOneShotSlot(oneShotSets, setId, slotIndex);
        if (!slot) return null;
        const trackId = oneshotTrackId(setId, slotIndex);
        return (
          <PadSheet
            key={trackId}
            slot={slot}
            files={audioFilesById}
            libraryFiles={audioFiles}
            collections={collections}
            volume={oneShots[trackId]?.volume ?? slot.volume}
            busy={oneshotAssigning[trackId] ?? false}
            error={oneshotSlotErrors[trackId] ?? null}
            ready={oneshotLoadState[trackId]?.status === "loaded"}
            onAssign={(audioFileId) => void assignOneShotSlot(setId, slotIndex, audioFileId)}
            onUploaded={addUploadedFile}
            onPreview={() => padActions.press(setId, slotIndex)}
            onVolumeLive={(volume) => {
              if (oneShots[trackId]) setOneShotVolume(trackId, volume, true);
            }}
            onVolume={(volume) => handleOneShotVolume(setId, slotIndex, volume)}
            onLoop={(loop) => handleOneShotLoop(setId, slotIndex, loop)}
            onRename={(name) => handleOneShotName(setId, slotIndex, name)}
            onIcon={(icon) => setOneShotIcon(setId, slotIndex, icon)}
            onClear={() => void clearOneShotSlot(setId, slotIndex)}
            onClose={() => setSheet({ kind: "set" })}
          />
        );
      }
      case "favorite":
        return (
          <FavoriteSheet
            position={sheet.position}
            sets={oneShotSets}
            files={audioFilesById}
            current={favorites.find((f) => f.position === sheet.position) ?? null}
            onPick={(pad) => {
              setFavorite(sheet.position, pad);
              closeSheet();
            }}
            onClose={closeSheet}
          />
        );
      case "tools":
        return (
          <ToolsSheet
            sceneId={sceneId}
            sceneName={scene.name}
            sceneDescription={scene.description}
            oneShotSetId={activeSet?.id}
            preparing={preparing}
            onUploaded={addUploadedFile}
            onAssigned={() => void fetchAll()}
            presets={mixPresets}
            onApplyPreset={applyPreset}
            onEditPreset={(preset) => setSheet({ kind: "editMix", presetId: preset.id })}
            crossfadeOptions={filledSlots
              .filter((s) => isLoaded(s.slotIndex))
              .map((s) => ({ slotIndex: s.slotIndex, label: trackName(s) }))}
            onCrossfade={(from, to, durationMs, curve) => {
              setSelectedMixId(null);
              handOverFromPreviousScene();
              crossfade(musicTrackId(from), musicTrackId(to), durationMs, { curve });
            }}
            onRenameScene={(name) => void renameScene(name)}
            campaigns={nav.campaigns}
            sceneCampaignId={scene.campaignId}
            onSceneCampaignChange={(campaignId) => void setSceneCampaign(campaignId)}
            onResetAudio={resetAudio}
            onDeleteScene={() => void deleteScene()}
            deletingScene={deletingScene}
            onLeave={onLeave}
            onClose={closeSheet}
          />
        );
    }
  }

  return (
    <div className="ly-player">
      <AudioDebugPanel />
      <h1 className="sr-only">{scene.name}</h1>
      {header}

      <Transport
        state={
          playingTracks.length > 0 || queuedSlots.length > 0
            ? "playing"
            : pausedSlots.length > 0
              ? "paused"
              : "idle"
        }
        canPlay={filledSlots.length > 0}
        onToggle={togglePlayback}
        onStop={stopEverything}
        master={masterVolume}
        onMasterLive={(volume) => setMasterVolume(volume, true)}
        onMaster={setMasterVolume}
        fadeMs={fadeDurationMs}
        onOpenFade={() => setSheet({ kind: "fade" })}
      />

      {draft ? (
        <PrepareBar
          mixName={draft.mix ? draft.mix.name || "Ny mix" : null}
          onOpenMix={() => setSheet({ kind: "draftMix" })}
          onCancel={cancelDraft}
          saving={draft.saving}
        />
      ) : (
        <QuickMixes
          presets={mixPresets}
          selectedId={selectedMixId}
          onPress={pressPreset}
          onEdit={(preset) => setSheet({ kind: "editMix", presetId: preset.id })}
          onMove={(from, to) => void swapMixes(from, to)}
          onSaveTo={(position) => setSheet({ kind: "saveMix", position })}
          canUndo={history.length > 0}
          onUndo={undoMix}
        />
      )}

      <h2 className="sr-only">Musik</h2>
      <div className="ly-band ly-buses">
        <div className="ly-bus-tabs" role="group" aria-label="Buss som visas">
          {MUSIC_BUSES.map((bus) => (
            <button
              key={bus.id}
              type="button"
              aria-pressed={shownBus === bus.id}
              onClick={() => setShownBus(bus.id)}
            >
              Buss {bus.letter}
            </button>
          ))}
        </div>
        {buses.map((bus) => (
          <div key={bus.id} className="ly-bus" data-shown={shownBus === bus.id}>
            <h3 className="ly-cinzel">Musikbuss {bus.letter}</h3>
            <Glyph name="Volume2" size={18} className="ly-volume-icon" />
            <Fader
              value={bus.volume}
              onLive={(volume) => setGroupVolume(bus.id, volume, true)}
              onCommit={(volume) => {
                setSelectedMixId(null);
                setGroupVolume(bus.id, volume);
              }}
              label={`Volym för musikbuss ${bus.letter}`}
            />
            <button
              type="button"
              className="ly-icon-button ly-loop"
              aria-pressed={bus.looping}
              aria-label={`Loopa musikbuss ${bus.letter}`}
              title={bus.looping ? "Loop på" : "Loop av"}
              onClick={() => toggleColumnLoop(bus.slots.map((s) => s.slotIndex))}
            >
              <Glyph name="Repeat" size={20} />
            </button>
          </div>
        ))}
      </div>

      <div ref={scrollerRef} className="ly-tracks">
        <div className="ly-columns">
          {buses.map((bus) =>
            bus.slots.map((slot, row) => {
              const { slotIndex, audioFileId } = slot;
              const trackId = musicTrackId(slotIndex);
              const track = tracks[trackId];
              const load = musicLoadState[slotIndex]?.status;
              const status: TrackStatus =
                load === "error" || track?.failed
                  ? "error"
                  : load === "loaded" && track
                    ? "ready"
                    : "loading";
              return (
                <div
                  key={slotIndex}
                  {...{ [SLOT_ATTRIBUTE]: slotIndex }}
                  className="ly-slot"
                  style={{ gridRow: row + 1 }}
                  data-shown={shownBus === bus.id}
                  data-dragging={slotDrag.from === slotIndex}
                  data-target={slotDrag.over === slotIndex}
                >
                  {audioFileId ? (
                    <TrackCard
                      slotIndex={slotIndex}
                      trackId={trackId}
                      fileId={audioFileId}
                      name={trackName(slot)}
                      status={status}
                      phase={trackPhase(track)}
                      queued={queuedSlots.includes(slotIndex)}
                      muted={track?.muted ?? false}
                      duration={track?.duration ?? 0}
                      volume={track?.volume ?? slot.volume}
                      movable={preparing}
                      getPosition={getPosition}
                      getFadeLight={getFadeLight}
                      actions={trackActions}
                    />
                  ) : (
                    <EmptyTrack
                      slotIndex={slotIndex}
                      busy={musicAssigning[slotIndex] ?? false}
                      error={musicSlotErrors[slotIndex] ?? null}
                      onAdd={trackActions.add}
                    />
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      <ElsewhereBar
        playing={playingTracks}
        scrollerRef={scrollerRef}
        getPosition={getPosition}
        onReveal={revealTrack}
      />
      <div className="ly-notice">
        <NoticeBar notice={notice} onDismiss={dismiss} />
      </div>

      <section className="ly-dock" data-favorites={showFavorites} aria-label="One-shots">
        <div className="ly-dock-head">
          <h2 className="ly-cinzel">One-shots</h2>
          <DropMenu
            className="ly-set"
            buttonClassName="ly-set-button"
            panelClassName="ly-set-menu"
            label={`Ljudset: ${activeSet?.name ?? "inget"}`}
            text={activeSet?.name ?? "Välj set"}
          >
            {(close) => (
              <SetChoices
                sets={oneShotSets}
                activeSetId={activeSet?.id ?? null}
                creating={creatingSet}
                onSelect={selectSet}
                onEdit={() => setSheet({ kind: "set" })}
                onCreate={() => void createOneShotSet()}
                onClose={close}
              />
            )}
          </DropMenu>
          {pageCount > 1 && (
            <div className="ly-pager" role="group" aria-label="Sida i ljudsetet">
              <button
                type="button"
                className="ly-icon-button"
                disabled={shownPage === 0}
                onClick={() => setPage(shownPage - 1)}
                aria-label="Föregående sida"
              >
                <Glyph name="ChevronLeft" size={18} />
              </button>
              <span aria-live="polite">
                {shownPage + 1}/{pageCount}
              </span>
              <button
                type="button"
                className="ly-icon-button"
                onClick={() => setPage((shownPage + 1) % pageCount)}
                aria-label="Nästa sida"
              >
                <Glyph name="ChevronRight" size={18} />
              </button>
            </div>
          )}
          <button
            type="button"
            className="ly-icon-button ly-star"
            aria-pressed={showFavorites}
            aria-label="Visa favoriter"
            onClick={() => setShowFavorites(!showFavorites)}
          >
            <Glyph name="Star" size={20} filled={showFavorites} />
          </button>
          <div className="ly-effects-fader">
            <Glyph name="Volume2" size={20} className="ly-volume-icon" />
            <Fader
              value={oneShotVolume}
              onLive={(volume) => setGroupVolume(ONESHOT_GROUP_ID, volume, true)}
              onCommit={(volume) => setGroupVolume(ONESHOT_GROUP_ID, volume)}
              label="Volym för alla one-shots"
              showPercent
            />
          </div>
        </div>

        <div className="ly-keys" data-row="set">
          {activeSet
            ? pagePads.map((slot) =>
                slot.audioFileId ? (
                  renderPad(slot)
                ) : (
                  <EmptyKey
                    key={slot.slotIndex}
                    label={`Lägg till effekt på plats ${slot.slotIndex}`}
                    onClick={() =>
                      setSheet({ kind: "pad", setId: slot.setId, slotIndex: slot.slotIndex })
                    }
                  />
                )
              )
            : !loading && <EmptyKey label="Skapa ett ljudset" onClick={() => void createOneShotSet()} />}
        </div>

        <h3 className="ly-favorites-head">
          <Glyph name="Star" size={18} />
          Favoriter
        </h3>
        <div className="ly-keys" data-row="favorites">
          {FAVORITE_POSITIONS.map((position) => {
            const favorite = favorites.find((f) => f.position === position);
            const slot =
              favorite && findOneShotSlot(oneShotSets, favorite.setId, favorite.slotIndex);
            const choose = () => setSheet({ kind: "favorite", position });
            return slot?.audioFileId ? (
              renderPad(slot, preparing ? choose : undefined)
            ) : (
              <EmptyKey key={position} label={`Välj favorit ${position}`} onClick={choose} />
            );
          })}
        </div>
      </section>

      {renderSheet()}
    </div>
  );
}
