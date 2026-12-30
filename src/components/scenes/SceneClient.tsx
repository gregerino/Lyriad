"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  fadeOutLingeringScene,
  ONESHOT_GROUP_ID,
  type RenewUrl,
  useAudioEngine,
} from "@/audio-engine";
import { AudioUploader } from "@/components/audio/AudioUploader";
import { AudioDebugPanel } from "@/components/scenes/AudioDebugPanel";
import { MixerMenu } from "@/components/scenes/MixerMenu";
import { groupKeyOf, OneShotSetTabs, UNGROUPED } from "@/components/scenes/OneShotSetTabs";
import { SceneArtwork } from "@/components/scenes/SceneArtwork";
import { SceneTabs } from "@/components/scenes/SceneTabs";
import { MusicSlotCard } from "@/components/slots/MusicSlotCard";
import { OneShotPad } from "@/components/slots/OneShotPad";
import type { SlotLoadState } from "@/components/slots/types";
import { SLOT_ATTRIBUTE, useSlotDrag } from "@/components/slots/useSlotDrag";
import { NoticeBar, useNotice } from "@/components/ui/Notice";
import { Popover } from "@/components/ui/Popover";
import { Tooltip } from "@/components/ui/Tooltip";
import { VolumeSlider } from "@/components/ui/VolumeSlider";
import {
  ChevronDownIcon,
  LibraryIcon,
  LoopIcon,
  PauseIcon,
  PlayIcon,
  SpeakerOnIcon,
  UploadIcon,
} from "@/components/ui/icons";
import { writeActiveCampaignId } from "@/lib/activeCampaign";
import { PLAYBACK_URL_TTL_SECONDS } from "@/lib/audio/limits";
import { FADE_SETTING_KEY } from "@/lib/fadeSetting";
import { LAST_SCENE_COOKIE } from "@/lib/lastScene";
import { useStoredSetting } from "@/lib/useStoredSetting";
import type {
  AudioFileWithMeta,
  Campaign,
  Collection,
  MixPreset,
  MusicSlot,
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

/**
 * How the user likes to work rather than anything about a particular scene,
 * so it follows the browser rather than the scene row — like FADE_SETTING_KEY.
 */
const EMPTY_PADS_SETTING_KEY = "lyriad:show-empty-oneshots";
/** Which one-shot set this scene was left on, per browser. */
const ACTIVE_SET_KEY = (sceneId: string) => `lyriad:oneshot-set:${sceneId}`;
/**
 * Which group the set tabs are narrowed to. Not per scene, unlike the set
 * itself: the group is how the shelf is being browsed, and it follows whichever
 * set is showing anyway.
 */
const ACTIVE_GROUP_KEY = "lyriad:oneshot-group";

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

/** How far down the page the mixer has to go before the compact transport takes over. */
const APP_HEADER_HEIGHT_PX = 56;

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
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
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

  const [collapsedColumns, setCollapsedColumns] = useState<Record<string, boolean>>({});
  /** Ticked fade length, applied to both directions of master play/pause. */
  const [fadeDurationMs, setFadeDurationMs] = useStoredSetting<number | null>(
    FADE_SETTING_KEY,
    null
  );
  /**
   * Whether the pad grid shows all twenty slots or only what is filled. A scene
   * with three sounds in it was otherwise seventeen dashed rectangles.
   */
  const [showEmptyPads, setShowEmptyPads] = useStoredSetting(EMPTY_PADS_SETTING_KEY, false);
  /**
   * The set the pad grid is showing. Remembered per scene even though sets are
   * shared: which bank of pads a scene wants is a property of the scene as
   * played, so a table that ended last week in "Strid" opens there again.
   */
  const [storedSetId, setStoredSetId] = useStoredSetting<string | null>(
    ACTIVE_SET_KEY(sceneId),
    null
  );
  /** The group the tabs are narrowed to; null shows every set at once. */
  const [groupFilter, setGroupFilter] = useStoredSetting<string | null>(ACTIVE_GROUP_KEY, null);

  /** True once the desk's own transport has scrolled out from under the header. */
  const [transportOffscreen, setTransportOffscreen] = useState(false);
  const compactTransportAnchors = useRef(new Set<Element>());
  const mobileTransportRef = useRef<HTMLDivElement>(null);
  const deskTransportRef = useRef<HTMLDivElement>(null);

  const [mixPresets, setMixPresets] = useState<MixPreset[]>([]);
  const [deletingPresetId, setDeletingPresetId] = useState<string | null>(null);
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
  const persistTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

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
    crossfade,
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

  /**
   * Falls back to the first set whenever the remembered one is gone — preferring
   * one from the group being browsed, so a scene with no memory of its own opens
   * in the group the switcher is on rather than dragging it elsewhere.
   */
  const activeSet =
    oneShotSets.find((set) => set.id === storedSetId) ??
    oneShotSets.find((set) => groupFilter === null || groupKeyOf(set) === groupFilter) ??
    oneShotSets[0] ??
    null;

  const audioFilesById = useMemo(
    () => new Map(audioFiles.map((f) => [f.id, f])),
    [audioFiles]
  );
  const musicLibraryFiles = useMemo(
    () => audioFiles.filter((f) => f.category === "music" || f.category === null),
    [audioFiles]
  );
  const oneshotLibraryFiles = useMemo(
    () => audioFiles.filter((f) => f.category === "oneshot" || f.category === null),
    [audioFiles]
  );

  async function fetchAll() {
    setLoadError(null);
    try {
      const [sceneRes, filesRes, setsRes, presetsRes, collectionsRes, campaignsRes] =
        await Promise.all([
          fetch(`/api/scenes/${sceneId}`),
          fetch("/api/audio-files"),
          fetch("/api/oneshot-sets"),
          fetch(`/api/scenes/${sceneId}/mix-presets`),
          fetch("/api/collections"),
          fetch("/api/campaigns"),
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
      // Only feeds the mixer menu's campaign picker; the tab bar fetches its
      // own list, so losing this costs the menu a dropdown and nothing else.
      if (campaignsRes.ok) {
        const { campaigns: campaignRows } = await campaignsRes.json();
        setCampaigns(campaignRows);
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

  /**
   * Watches whichever transport this breakpoint actually renders and reports
   * when it has scrolled up past the app header. Both anchors are observed:
   * the one belonging to the other breakpoint is `display: none`, which never
   * reports a negative top, so exactly one of them can ever be "passed".
   */
  useEffect(() => {
    const anchors = [mobileTransportRef.current, deskTransportRef.current].filter(
      (el): el is HTMLDivElement => el !== null
    );
    if (anchors.length === 0) return;

    const passed = compactTransportAnchors.current;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          // isIntersecting alone can't tell "scrolled above" from "still below
          // the fold", and only the former should summon the compact bar.
          if (!entry.isIntersecting && entry.boundingClientRect.top < 0) {
            passed.add(entry.target);
          } else {
            passed.delete(entry.target);
          }
        }
        setTransportOffscreen(passed.size > 0);
      },
      { rootMargin: `-${APP_HEADER_HEIGHT_PX}px 0px 0px 0px` }
    );
    for (const anchor of anchors) observer.observe(anchor);

    return () => {
      observer.disconnect();
      passed.clear();
    };
    // The anchors only exist once the scene has rendered, so this has to re-run
    // when it arrives — and again if the user navigates to a different one.
  }, [scene?.id]);

  /**
   * Keeps the group switcher on the group the showing set actually belongs to.
   * The set is remembered per scene and the group is not, so opening a scene
   * that ended in another group would otherwise show a row of tabs with no
   * active one in it.
   */
  useEffect(() => {
    if (!activeSet || groupFilter === null) return;
    const key = groupKeyOf(activeSet);
    if (key !== groupFilter) setGroupFilter(key);
  }, [activeSet, groupFilter, setGroupFilter]);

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
    loop: boolean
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
      await loadTrackFromUrl(
        musicTrackId(slotIndex),
        file.filename,
        file.playbackUrl,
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
    // Only the set on screen is decoded, and what it decodes stays loaded for as
    // long as the scene is: switching back to a set is instant, and a looping
    // pad fired in one set keeps playing while another set is showing.
    for (const slot of activeSet?.slots ?? []) {
      const trackId = oneshotTrackId(slot.setId, slot.slotIndex);
      if (slot.audioFileId) {
        if (loadedOneshotRef.current[trackId] !== slot.audioFileId) {
          loadedOneshotRef.current[trackId] = slot.audioFileId;
          void loadOneshotAudio(
            slot.setId,
            slot.slotIndex,
            slot.audioFileId,
            slot.volume,
            slot.loop
          );
        }
      } else if (loadedOneshotRef.current[trackId]) {
        delete loadedOneshotRef.current[trackId];
        removeOneShotSlot(trackId);
        setOneshotLoadState((prev) => ({ ...prev, [trackId]: { status: "idle" } }));
      }
    }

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
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally re-runs only on scene/set/audioFilesById changes; engine calls are ref-guarded above
  }, [scene, oneShotSets, activeSet?.id, audioFilesById]);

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
    if (timers[key]) clearTimeout(timers[key]);
    timers[key] = setTimeout(() => {
      delete timers[key];
      fn();
    }, delay);
  }

  useEffect(() => {
    const timers = persistTimers.current;
    return () => {
      for (const timer of Object.values(timers)) clearTimeout(timer);
    };
  }, []);

  function queueMusicWrite<T>(write: () => Promise<T>): Promise<T> {
    const result = musicWritesRef.current.then(write);
    musicWritesRef.current = result.catch(() => undefined);
    return result;
  }

  function patchMusicSlot(slotIndex: number, body: Record<string, unknown>) {
    const swapCount = swapCountRef.current;
    return queueMusicWrite(() => sendMusicSlotPatch(slotIndex, body, swapCount));
  }

  async function sendMusicSlotPatch(
    slotIndex: number,
    body: Record<string, unknown>,
    swapCount: number
  ): Promise<{ ok: boolean; status: number; error?: string; stale?: boolean }> {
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
      if (swapCount === swapCountRef.current) {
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
    setMixPresets((prev) =>
      prev.map((preset) => ({ ...preset, slotVolumes: swapKeys(preset.slotVolumes, from, to) }))
    );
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
    for (const slotIndex of [from, to]) {
      const key = `music-volume-${slotIndex}`;
      const timer = persistTimers.current[key];
      if (!timer) continue;
      clearTimeout(timer);
      delete persistTimers.current[key];
      const volume = scene.musicSlots.find((s) => s.slotIndex === slotIndex)?.volume;
      if (volume !== undefined) void patchMusicSlot(slotIndex, { volume });
    }

    applyMusicSwap(from, to);
    const swapCount = swapCountRef.current;

    const ok = await queueMusicWrite(async () => {
      const res = await fetch(`/api/scenes/${sceneId}/music-slots/swap`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from, to }),
      }).catch(() => null);
      return res?.ok ?? false;
    });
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

  const slotDrag = useSlotDrag({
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
    const previous = scene?.musicSlots.find((s) => s.slotIndex === slotIndex)?.volume;
    if (tracks[trackId]) setVolume(trackId, volume);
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
   * What a slot's own transport button does. Settles on pause, matching the
   * master row: the playhead survives, so pressing play again picks the track
   * up where it was rather than restarting it from the top.
   */
  function pauseMusic(slotIndex: number) {
    const trackId = musicTrackId(slotIndex);
    if (fadeDurationMs) fadeOut(trackId, fadeDurationMs, { then: "pause" });
    else pause(trackId);
  }

  /** The deliberate version, from the slot's menu: silence and rewind. */
  function stopMusic(slotIndex: number) {
    const trackId = musicTrackId(slotIndex);
    if (fadeDurationMs) fadeOut(trackId, fadeDurationMs, { then: "stop" });
    else stop(trackId);
  }

  function toggleMasterPlayback() {
    const loaded = scene?.musicSlots.filter(
      (s) => musicLoadState[s.slotIndex]?.status === "loaded"
    );
    if (!loaded || loaded.length === 0) return;
    const anyPlaying = loaded.some((s) => tracks[musicTrackId(s.slotIndex)]?.isPlaying);
    if (!anyPlaying) handOverFromPreviousScene();
    for (const s of loaded) {
      const trackId = musicTrackId(s.slotIndex);
      if (anyPlaying) {
        if (!tracks[trackId]?.isPlaying) continue;
        // Fading settles on pause, not stop, so the playhead survives — pressing
        // play again picks up where the fade left off, same as an instant pause.
        if (fadeDurationMs) fadeOut(trackId, fadeDurationMs, { then: "pause" });
        else pause(trackId);
      } else if (fadeDurationMs) {
        fadeIn(trackId, fadeDurationMs);
      } else {
        play(trackId);
      }
    }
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

    // Only what the engine actually holds: it throws on an unknown track, and
    // most slots in a scene are empty or not loaded yet.
    for (const slot of scene.musicSlots) {
      const trackId = musicTrackId(slot.slotIndex);
      if (tracks[trackId]) stop(trackId);
    }
    // Every set, not just the one on screen: a looping pad left running in
    // another set is exactly what "Återställ ljud" is for.
    for (const set of oneShotSets) {
      for (const slot of set.slots) {
        const trackId = oneshotTrackId(set.id, slot.slotIndex);
        if (oneShots[trackId]) stopOneShot(trackId);
      }
    }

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

  /**
   * Switching group switches the bank: the tabs narrow, and unless the set
   * already showing lives in the group being opened, the first of its sets
   * takes over the grid. "Alla grupper" only widens the row and leaves the
   * showing set alone.
   */
  function selectGroup(groupKey: string | null) {
    setGroupFilter(groupKey);
    if (groupKey === null) return;
    if (activeSet && groupKeyOf(activeSet) === groupKey) return;
    const firstInGroup = oneShotSets.find((set) => groupKeyOf(set) === groupKey);
    if (firstInGroup) setStoredSetId(firstInGroup.id);
  }

  async function createOneShotSet() {
    setCreatingSet(true);
    try {
      // A set made while a group is showing joins it — that is where the user
      // is looking, and an ungrouped set would land outside the current tabs.
      const groupName = groupFilter && groupFilter !== UNGROUPED ? groupFilter : null;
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
      setStoredSetId(set.id);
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
    // The switcher follows the set that just moved, so the grid it is showing
    // stays in the tab row rather than being filtered out from under itself.
    if (groupFilter !== null && setId === activeSet?.id) {
      setGroupFilter(groupName ?? UNGROUPED);
    }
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
    if (storedSetId === setId) setStoredSetId(null);
  }

  function applyMixPreset(preset: MixPreset) {
    setMasterVolume(preset.masterVolume);
    for (const [groupId, volume] of Object.entries(preset.groupVolumes)) {
      setGroupVolume(groupId, volume);
    }
    for (const [slotIndexRaw, volume] of Object.entries(preset.slotVolumes)) {
      handleMusicVolume(Number(slotIndexRaw), volume);
    }
  }

  /** Resolves to an error message for the caller to show, or null on success. */
  async function saveMixPreset(name: string): Promise<string | null> {
    const trimmedName = name.trim();
    if (!trimmedName || !scene) return "Mixen behöver ett namn";
    try {
      const groupVolumes = Object.fromEntries(
        musicColumns.map((column) => [column.id, groups[column.id]?.volume ?? 1])
      );
      const slotVolumes = Object.fromEntries(
        scene.musicSlots
          .filter((s) => s.audioFileId)
          .map((s) => [
            String(s.slotIndex),
            tracks[musicTrackId(s.slotIndex)]?.volume ?? s.volume,
          ])
      );
      const res = await fetch(`/api/scenes/${sceneId}/mix-presets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmedName, masterVolume, groupVolumes, slotVolumes }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Kunde inte spara mixen");
      }
      const { preset } = await res.json();
      setMixPresets((prev) => [...prev, preset]);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : "Kunde inte spara mixen";
    }
  }

  async function deleteMixPreset(presetId: string) {
    setDeletingPresetId(presetId);
    try {
      const res = await fetch(`/api/scenes/${sceneId}/mix-presets/${presetId}`, {
        method: "DELETE",
      });
      if (!res.ok) return;
      setMixPresets((prev) => prev.filter((p) => p.id !== presetId));
    } finally {
      setDeletingPresetId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-sm text-muted-foreground">Laddar scen…</p>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3">
        <p className="text-sm text-muted-foreground">Scenen hittades inte.</p>
        <Link href="/scenes" className="focus-ring rounded-sm text-sm text-ember-400 hover:text-ember-300">
          Tillbaka till scener
        </Link>
      </div>
    );
  }

  if (loadError || !scene) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3">
        <p className="text-sm text-danger-foreground">{loadError ?? "Kunde inte ladda scenen"}</p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void fetchAll();
          }}
          className="focus-ring rounded-sm text-sm text-ember-400 hover:text-ember-300"
        >
          Försök igen
        </button>
      </div>
    );
  }

  const loadedMusicTrackIds = scene.musicSlots.filter(
    (s) => musicLoadState[s.slotIndex]?.status === "loaded"
  );
  const anyMusicPlaying = loadedMusicTrackIds.some(
    (s) => tracks[musicTrackId(s.slotIndex)]?.isPlaying
  );
  const transportStatus =
    loadedMusicTrackIds.length === 0 ? "Inga spår laddade" : anyMusicPlaying ? "Spelar" : "Pausad";

  const activeSetSlots = activeSet?.slots ?? [];
  const filledOneShots = activeSetSlots.filter((s) => s.audioFileId);
  const firstFreeOneShot = activeSetSlots.find((s) => !s.audioFileId);
  // Collapsed, the grid shows what is filled plus one way in — twenty dashed
  // rectangles is a lot of nothing to look at on a scene with three sounds.
  const visibleOneShots = showEmptyPads
    ? activeSetSlots
    : [...filledOneShots, ...(firstFreeOneShot ? [firstFreeOneShot] : [])];
  // Named for what they are rather than where they sit: below `sm` the two
  // columns stack, at which point "the left one" is describing nothing.
  const musicColumns = [
    {
      id: "left",
      label: "Musikbuss A",
      slots: scene.musicSlots.slice(0, MUSIC_COLUMN_SIZE),
    },
    { id: "right", label: "Musikbuss B", slots: scene.musicSlots.slice(MUSIC_COLUMN_SIZE) },
  ];

  function renderMusicColumn(column: { id: string; label: string; slots: MusicSlot[] }) {
    const allLooping = column.slots.length > 0 && column.slots.every((s) => s.loop);
    const busVolume = groups[column.id]?.volume ?? 1;
    const isCollapsed = collapsedColumns[column.id] ?? false;

    return (
      <div key={column.id} className="flex min-w-0 flex-col gap-3">
        <div className="flex items-center gap-2 px-1">
          <h3 className="sr-only">{column.label}</h3>
          <SpeakerOnIcon className="h-3.5 w-3.5 flex-none text-muted-foreground" />
          <VolumeSlider
            value={busVolume}
            onChange={(v) => setGroupVolume(column.id, v)}
            className="w-full"
            aria-label={`Bussvolym för ${column.label}`}
          />
          <Tooltip label={allLooping ? "Loop på" : "Loop av"} align="end" className="flex-none">
            <button
              type="button"
              onClick={() => toggleColumnLoop(column.slots.map((s) => s.slotIndex))}
              aria-pressed={allLooping}
              aria-label={
                allLooping
                  ? `Stäng av loop för ${column.label}`
                  : `Loopa ${column.label}`
              }
              className={`focus-ring flex h-7 w-7 flex-none items-center justify-center rounded-md transition ${
                allLooping
                  ? "text-ember-300"
                  : "text-muted-foreground hover:text-ember-300"
              }`}
            >
              <LoopIcon className="h-4 w-4" />
            </button>
          </Tooltip>
          <Tooltip label={isCollapsed ? "Visa kolumn" : "Dölj kolumn"} align="end" className="flex-none">
            <button
              type="button"
              onClick={() =>
                setCollapsedColumns((prev) => ({ ...prev, [column.id]: !isCollapsed }))
              }
              aria-expanded={!isCollapsed}
              aria-label={isCollapsed ? `Visa ${column.label}` : `Dölj ${column.label}`}
              className="focus-ring flex h-7 w-7 flex-none items-center justify-center rounded-md text-muted-foreground transition hover:text-parchment-100"
            >
              <ChevronDownIcon className={`h-4 w-4 transition ${isCollapsed ? "" : "rotate-180"}`} />
            </button>
          </Tooltip>
        </div>

        {!isCollapsed && (
          <div className="flex flex-col gap-3">
            {column.slots.map((slot) => (
              <div
                key={slot.slotIndex}
                {...{ [SLOT_ATTRIBUTE]: slot.slotIndex }}
                className={`rounded-xl ${
                  slotDrag.from === slot.slotIndex
                    ? "relative z-30 opacity-90 shadow-lg"
                    : slotDrag.over === slot.slotIndex
                      ? "ring-2 ring-ember-400/70"
                      : ""
                }`}
              >
                <MusicSlotCard
                  slot={slot}
                  file={slot.audioFileId ? (audioFilesById.get(slot.audioFileId) ?? null) : null}
                  libraryFiles={musicLibraryFiles}
                  collections={collections}
                  track={tracks[musicTrackId(slot.slotIndex)]}
                  loadState={musicLoadState[slot.slotIndex] ?? { status: "idle" }}
                  assigning={musicAssigning[slot.slotIndex] ?? false}
                  assignError={musicSlotErrors[slot.slotIndex] ?? null}
                  onAssign={(audioFileId) => void assignMusicSlot(slot.slotIndex, audioFileId)}
                  onUploaded={addUploadedFile}
                  onClear={() => void clearMusicSlot(slot.slotIndex)}
                  onRetry={() => {
                    if (slot.audioFileId)
                      void loadMusicAudio(slot.slotIndex, slot.audioFileId, slot.volume, slot.loop);
                  }}
                  onPlay={() => startMusic(slot.slotIndex)}
                  onPause={() => pauseMusic(slot.slotIndex)}
                  onStop={() => stopMusic(slot.slotIndex)}
                  onSeek={(position) => seek(musicTrackId(slot.slotIndex), position)}
                  getPosition={getPosition}
                  onVolumeChange={(volume) => handleMusicVolume(slot.slotIndex, volume)}
                  onLoopChange={(loop) => handleMusicLoop(slot.slotIndex, loop)}
                  onMuteChange={(muted) => handleMusicMute(slot.slotIndex, muted)}
                  onRename={(name) => handleMusicName(slot.slotIndex, name)}
                  movable={!isMusicSlotBusy(slot.slotIndex)}
                  onDragStart={(event) => slotDrag.start(slot.slotIndex, event)}
                  onNudge={(columns, rows) => nudgeMusicSlot(slot.slotIndex, columns, rows)}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const oneShotBusVolume = groups[ONESHOT_GROUP_ID]?.volume ?? 1;

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[100rem] flex-col px-4 py-4 sm:px-6">
      <AudioDebugPanel />
      <header className="flex items-center gap-3">
        <SceneTabs
          currentSceneId={scene.id}
          currentSceneName={scene.name}
          currentSceneCampaignId={scene.campaignId}
        />

        <div className="flex flex-none items-center gap-2">
          <Tooltip label="Ljudbibliotek" align="end">
            <Link
              href="/library"
              aria-label="Ljudbibliotek"
              className="focus-ring flex h-9 w-9 items-center justify-center rounded-lg border border-border-strong text-muted-foreground transition hover:border-ember-400/40 hover:text-ember-300"
            >
              <LibraryIcon className="h-4 w-4" />
            </Link>
          </Tooltip>

          <Popover
            panelClassName="w-80 max-w-[calc(100vw-2rem)]"
            trigger={({ open, toggle }) => (
              <Tooltip label="Ladda upp ljud" align="end">
                <button
                  type="button"
                  onClick={toggle}
                  aria-expanded={open}
                  aria-label="Ladda upp ljud"
                  className={`focus-ring flex h-9 w-9 items-center justify-center rounded-lg border transition ${
                    open
                      ? "border-ember-400/60 bg-ember-400/10 text-ember-300"
                      : "border-border-strong text-muted-foreground hover:border-ember-400/40 hover:text-ember-300"
                  }`}
                >
                  <UploadIcon className="h-4 w-4" />
                </button>
              </Tooltip>
            )}
          >
            <AudioUploader
              sceneId={sceneId}
              oneShotSetId={activeSet?.id}
              onUploaded={() => void fetchAll()}
              onAssigned={() => void fetchAll()}
            />
          </Popover>

          <MixerMenu
            fadeDurationsMs={FADE_DURATIONS_MS}
            fadeDurationMs={fadeDurationMs}
            onFadeDurationChange={setFadeDurationMs}
            presets={mixPresets}
            onApplyPreset={applyMixPreset}
            onDeletePreset={(presetId) => void deleteMixPreset(presetId)}
            deletingPresetId={deletingPresetId}
            onSavePreset={saveMixPreset}
            crossfadeOptions={loadedMusicTrackIds.map((s) => ({
              slotIndex: s.slotIndex,
              label: s.name ?? `Musikplats ${s.slotIndex}`,
            }))}
            onCrossfade={(from, to, durationMs, curve) => {
              handOverFromPreviousScene();
              crossfade(musicTrackId(from), musicTrackId(to), durationMs, { curve });
            }}
            sceneName={scene.name}
            onRenameScene={(name) => void renameScene(name)}
            campaigns={campaigns}
            sceneCampaignId={scene.campaignId}
            onSceneCampaignChange={(campaignId) => void setSceneCampaign(campaignId)}
            onResetAudio={resetAudio}
            onDeleteScene={() => void deleteScene()}
            deletingScene={deletingScene}
          />
        </div>
      </header>

      <div className="mt-6 text-center">
        <h1 className="font-display text-xl font-medium tracking-wide text-parchment-100 sm:text-2xl">
          {scene.name}
        </h1>
        {scene.description && (
          <p className="mt-1 text-xs text-muted-foreground">{scene.description}</p>
        )}
      </div>

      {/* Below the artwork breakpoint the master controls need a home of their own,
          since the centre column (and its orb) only exists from lg up. */}
      <div
        ref={mobileTransportRef}
        className="mt-5 flex items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2 lg:hidden"
      >
        <Tooltip
          label={anyMusicPlaying ? "Pausa all musik" : "Spela all musik"}
          className="flex-none"
        >
          <button
            type="button"
            onClick={toggleMasterPlayback}
            disabled={loadedMusicTrackIds.length === 0}
            aria-label={anyMusicPlaying ? "Pausa all musik" : "Spela all musik"}
            className="focus-ring flex h-10 w-10 flex-none items-center justify-center rounded-full bg-gradient-to-b from-ember-400 to-ember-500 text-ink-950 shadow-glow-sm transition hover:shadow-glow disabled:cursor-not-allowed disabled:from-ink-700 disabled:to-ink-700 disabled:text-parchment-500/50 disabled:shadow-none"
          >
            {anyMusicPlaying ? (
              <PauseIcon className="h-4 w-4" />
            ) : (
              <PlayIcon className="h-4 w-4 translate-x-0.5" />
            )}
          </button>
        </Tooltip>
        <span className="flex-none text-xs text-muted-foreground">{transportStatus}</span>
        <SpeakerOnIcon className="ml-auto h-3.5 w-3.5 flex-none text-muted-foreground" />
        <VolumeSlider
          value={masterVolume}
          onChange={setMasterVolume}
          className="w-full max-w-[14rem]"
          aria-label="Mastervolym"
        />
      </div>

      {/* The desk is taller than any screen it runs on, and the master transport
          lives at the top of it — so once it scrolls away, a compact stand-in
          takes over rather than leaving the one-shots with no way to stop the
          music. Fixed under the app header, which owns the top 56px. */}
      <div
        aria-hidden={!transportOffscreen}
        inert={!transportOffscreen}
        className={`fixed inset-x-0 top-14 z-30 px-4 transition-opacity duration-200 sm:px-6 ${
          transportOffscreen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <div className="mx-auto flex w-full max-w-[100rem] items-center gap-3 rounded-xl border border-border bg-surface/95 px-3 py-2 shadow-lg backdrop-blur">
          <Tooltip
            label={anyMusicPlaying ? "Pausa all musik" : "Spela all musik"}
            placement="bottom"
            align="start"
            className="flex-none"
          >
            <button
              type="button"
              onClick={toggleMasterPlayback}
              disabled={loadedMusicTrackIds.length === 0}
              aria-label={anyMusicPlaying ? "Pausa all musik" : "Spela all musik"}
              className="focus-ring flex h-9 w-9 flex-none items-center justify-center rounded-full bg-gradient-to-b from-ember-400 to-ember-500 text-ink-950 shadow-glow-sm transition hover:shadow-glow disabled:cursor-not-allowed disabled:from-ink-700 disabled:to-ink-700 disabled:text-parchment-500/50 disabled:shadow-none"
            >
              {anyMusicPlaying ? (
                <PauseIcon className="h-4 w-4" />
              ) : (
                <PlayIcon className="h-4 w-4 translate-x-0.5" />
              )}
            </button>
          </Tooltip>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            <span className="text-parchment-200">{scene.name}</span>
            <span className="mx-1.5">·</span>
            {transportStatus}
          </span>
          <SpeakerOnIcon className="h-3.5 w-3.5 flex-none text-muted-foreground" />
          <VolumeSlider
            value={masterVolume}
            onChange={setMasterVolume}
            className="w-full max-w-[10rem] flex-none"
            aria-label="Mastervolym"
          />
        </div>
      </div>

      {/* Two slot columns from tablet width up (iPad portrait is 768–834px). The
          centre column is desktop-only: on a tablet that width is worth more to
          the slots than to the artwork. */}
      {/* The music half of the desk carries no visible heading — the two bus
          faders are self-evident on screen — but without one there is no way
          to find it, or tell it from the one-shots, by structure alone. */}
      <h2 className="sr-only">Musik</h2>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,16rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)_minmax(0,1fr)]">
        {renderMusicColumn(musicColumns[0])}

        <div className="hidden flex-col items-center gap-4 lg:flex">
          <div className="flex w-full items-center gap-2 px-1">
            <SpeakerOnIcon className="h-3.5 w-3.5 flex-none text-muted-foreground" />
            <VolumeSlider
              value={masterVolume}
              onChange={setMasterVolume}
              className="w-full"
              aria-label="Mastervolym"
            />
          </div>

          <SceneArtwork sceneId={scene.id} active={anyMusicPlaying} className="max-w-[18rem]" />

          <div className="flex flex-col items-center gap-2">
            <Tooltip label={anyMusicPlaying ? "Pausa all musik" : "Spela all musik"}>
              <button
                type="button"
                onClick={toggleMasterPlayback}
                disabled={loadedMusicTrackIds.length === 0}
                aria-label={anyMusicPlaying ? "Pausa all musik" : "Spela all musik"}
                className="focus-ring flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-b from-ember-400 to-ember-500 text-ink-950 shadow-glow-sm transition hover:shadow-glow disabled:cursor-not-allowed disabled:from-ink-700 disabled:to-ink-700 disabled:text-parchment-500/50 disabled:shadow-none"
              >
                {anyMusicPlaying ? (
                  <PauseIcon className="h-5 w-5" />
                ) : (
                  <PlayIcon className="h-5 w-5 translate-x-0.5" />
                )}
              </button>
            </Tooltip>
            <p className="text-xs text-muted-foreground">{transportStatus}</p>
          </div>
          <div ref={deskTransportRef} aria-hidden="true" />
        </div>

        {renderMusicColumn(musicColumns[1])}
      </div>

      <section className="mt-10 border-t border-border pt-5">
        <div className="flex flex-wrap items-center gap-4">
          <h2 className="flex-none font-display text-lg font-medium tracking-wide text-parchment-100">
            One-shots
          </h2>
          <span className="flex-none font-mono text-xs text-muted-foreground">
            {filledOneShots.length}/{activeSetSlots.length}
          </span>

          <div className="flex min-w-0 flex-1 items-center justify-center gap-2 sm:max-w-xs">
            <SpeakerOnIcon className="h-3.5 w-3.5 flex-none text-muted-foreground" />
            <VolumeSlider
              value={oneShotBusVolume}
              onChange={(v) => setGroupVolume(ONESHOT_GROUP_ID, v)}
              className="w-full"
              aria-label="Volym för alla one-shots"
            />
          </div>

          <div className="flex flex-none items-center gap-2">
            {/* Always offered, even on an empty scene: with the grid collapsed
                to a single "+" there has to be a visible way to see the rest. */}
            <button
              type="button"
              onClick={() => setShowEmptyPads(!showEmptyPads)}
              aria-pressed={showEmptyPads}
              className="focus-ring rounded-md px-2 py-1 text-xs text-muted-foreground transition hover:text-ember-300"
            >
              {showEmptyPads ? "Dölj tomma platser" : "Visa alla platser"}
            </button>
            <Tooltip label="Ljudbibliotek" align="end">
              <Link
                href="/library"
                aria-label="Ljudbibliotek"
                className="focus-ring flex h-9 w-9 items-center justify-center rounded-lg border border-border-strong text-muted-foreground transition hover:border-ember-400/40 hover:text-ember-300"
              >
                <LibraryIcon className="h-4 w-4" />
              </Link>
            </Tooltip>
            <Popover
              panelClassName="w-80 max-w-[calc(100vw-2rem)]"
              trigger={({ open, toggle }) => (
                <Tooltip label="Ladda upp one-shot" align="end">
                  <button
                    type="button"
                    onClick={toggle}
                    aria-expanded={open}
                    aria-label="Ladda upp one-shot"
                    className={`focus-ring flex h-9 w-9 items-center justify-center rounded-lg border transition ${
                      open
                        ? "border-ember-400/60 bg-ember-400/10 text-ember-300"
                        : "border-border-strong text-muted-foreground hover:border-ember-400/40 hover:text-ember-300"
                    }`}
                  >
                    <UploadIcon className="h-4 w-4" />
                  </button>
                </Tooltip>
              )}
            >
              <AudioUploader
                category="oneshot"
                sceneId={sceneId}
                oneShotSetId={activeSet?.id}
                onUploaded={() => void fetchAll()}
                onAssigned={() => void fetchAll()}
              />
            </Popover>
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <OneShotSetTabs
            sets={oneShotSets}
            activeSetId={activeSet?.id ?? null}
            groupFilter={groupFilter}
            onSelectGroup={selectGroup}
            onSelect={setStoredSetId}
            onCreate={() => void createOneShotSet()}
            onRename={renameOneShotSet}
            onGroupChange={setOneShotSetGroup}
            onDelete={(setId) => void deleteOneShotSet(setId)}
            creating={creatingSet}
          />
        </div>

        {!activeSet && (
          <p className="mt-4 rounded-lg border border-dashed border-border-strong px-4 py-6 text-center text-sm text-muted-foreground">
            Inga one-shot-set än. Ett set är en bank med pads som vilken scen som
            helst kan visa — skapa det första med <span className="text-parchment-200">+</span>.
          </p>
        )}

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-10">
          {visibleOneShots.map((slot) => {
            const trackId = oneshotTrackId(slot.setId, slot.slotIndex);
            return (
              <OneShotPad
                key={trackId}
                slot={slot}
                file={slot.audioFileId ? (audioFilesById.get(slot.audioFileId) ?? null) : null}
                libraryFiles={oneshotLibraryFiles}
                collections={collections}
                oneShot={oneShots[trackId]}
                loadState={oneshotLoadState[trackId] ?? { status: "idle" }}
                assigning={oneshotAssigning[trackId] ?? false}
                assignError={oneshotSlotErrors[trackId] ?? null}
                onAssign={(audioFileId) =>
                  void assignOneShotSlot(slot.setId, slot.slotIndex, audioFileId)
                }
                onUploaded={addUploadedFile}
                onClear={() => void clearOneShotSlot(slot.setId, slot.slotIndex)}
                onRetry={() => {
                  if (slot.audioFileId)
                    void loadOneshotAudio(
                      slot.setId,
                      slot.slotIndex,
                      slot.audioFileId,
                      slot.volume,
                      slot.loop
                    );
                }}
                onTrigger={() => triggerOneShot(trackId)}
                onStop={() => stopOneShot(trackId)}
                onVolumeChange={(volume) =>
                  handleOneShotVolume(slot.setId, slot.slotIndex, volume)
                }
                onLoopChange={(loop) => handleOneShotLoop(slot.setId, slot.slotIndex, loop)}
                onRename={(name) => handleOneShotName(slot.setId, slot.slotIndex, name)}
              />
            );
          })}
        </div>
      </section>

      <NoticeBar notice={notice} onDismiss={dismiss} />
    </div>
  );
}
