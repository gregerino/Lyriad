import { debugLog, tapLevel, watchContext, watchElement } from "./audioDebug";

export type FadeCurve = "linear" | "exponential";

export type TrackState = {
  id: string;
  name: string;
  duration: number;
  isPlaying: boolean;
  loop: boolean;
  volume: number;
  muted: boolean;
  /** True from the moment a fadeIn/fadeOut is asked for until its ramp lands. */
  fading: boolean;
  /** Asked to play, but not a sound out of it yet — still buffering. */
  starting: boolean;
  /** True while the track is on its way out: still sounding, but already let go of. */
  fadingOut: boolean;
  /** The stream gave out and could not be brought back; the track has to be loaded again. */
  failed: boolean;
};

/** How far in a track has faded, 0-1, and where that is heading. */
export type FadeLight = { value: number; target: number };

export type OneShotState = {
  id: string;
  name: string;
  duration: number;
  volume: number;
  /** When set, a triggered instance repeats until it is stopped. */
  loop: boolean;
  /** How many overlapping instances of this slot are currently playing. */
  activeCount: number;
};

/** Where a mix wants one track — see AudioEngine.applyMix. */
export type MixTrack = {
  id: string;
  volume: number;
  /** Whether it plays in the mix; null leaves that as it is and sets the level only. */
  active: boolean | null;
};

export type GroupState = {
  volume: number;
};

export type EngineState = {
  tracks: Record<string, TrackState>;
  oneShots: Record<string, OneShotState>;
  masterVolume: number;
  groups: Record<string, GroupState>;
};

/** A ramp in flight. Everything about it follows from `startedAt` and the clock. */
type Fade = {
  /** Ends of the multiplier on the track's volume — see Track.fadeGain. */
  gainFrom: number;
  gainTo: number;
  /** Ends of the light on its card — see Track.light. */
  lightFrom: number;
  lightTo: number;
  /** On the track's fade clock, in seconds — see fadeClock. */
  startedAt: number;
  seconds: number;
  curve: FadeCurve;
  /** performance.now() by which it must have landed if the audio clock has stopped. */
  giveUpAt: number;
  /** Steps an element's volume, and watches for the end. */
  timer: ReturnType<typeof setInterval>;
};

type Track = {
  name: string;
  /**
   * Music streams from a media element rather than a decoded AudioBuffer.
   * decodeAudioData inflates a file to raw float PCM — a 74 MB, 65-minute
   * track becomes ~1.4 GB in memory, which kills the tab outright on iPad.
   *
   * Where it can, the element stays out of the Web Audio graph and is driven
   * by its own `volume`. Routing it through createMediaElementSource is a
   * well-known source of silence on iOS: the node needs a CORS-clean response
   * to avoid being muted as tainted media, and it depends on an AudioContext
   * unlocked by a user gesture. iOS is also exactly where `volume` can't be
   * set, though, so there the graph is the only way to a level — see
   * levelGain, and routeElement for how those two risks are met.
   */
  element: HTMLAudioElement;
  groupId: string;
  muted: boolean;
  /** Target volume (0-1) — what the slider shows, independent of any fade in flight. */
  volume: number;
  /**
   * Multiplier owned by the fades; 1 when none has run. Passes 1 while a mix
   * turns a playing track down, since `volume` is then already at its new place.
   */
  fadeGain: number;
  /**
   * How far in the track has faded, 0-1, which is what its card shows. Moves
   * with fadeGain but leaves every level out of it: a track that carries on
   * through a mix change stays at 1 while its volume glides.
   */
  light: number;
  fade: Fade | null;
  /**
   * Set while a fade in is holding at silence, waiting for the element to
   * actually start; calling it drops that wait.
   */
  cancelPendingFade: (() => void) | null;
  /** Set when the track owns an object URL (local File) and must revoke it. */
  objectUrl: string | null;
  /**
   * What the caller says this track is playing (e.g. an audio file id), so a
   * scene taking back an engine it left playing can tell which slots already
   * hold the right file and must not be reloaded out from under the music.
   */
  sourceKey: string | null;
  /** Carries the track's level where the element's own volume can't — see elementVolumeIsFixed. */
  levelGain: GainNode | null;
  /**
   * Set while the track is paused or stopped as far as anyone can tell, yet
   * its element is still running at silence — the position it was halted at.
   * See halt() for why.
   */
  parkedAt: number | null;
  /**
   * Where a fresh URL for this track's file comes from, and how often to ask —
   * null for a local File, whose object URL never runs out. See renewSource.
   */
  renewUrl: RenewUrl | null;
  renewTimer: ReturnType<typeof setInterval> | null;
  /** A renewed URL waiting for the element to be really paused before it goes in. */
  pendingUrl: string | null;
  /** When the element was given the URL it is playing from; see refreshIfStale. */
  urlSetAt: number;
  /** Arms when playback waits for data; fires recover() if it never arrives. */
  stallTimer: ReturnType<typeof setTimeout> | null;
  /** Recoveries since the track last played, so a file that is truly gone isn't retried forever. */
  recoveries: number;
};

/** A signed URL runs out; this is how a track gets a new one. */
export type RenewUrl = {
  resolve: () => Promise<string>;
  everyMs: number;
};

/**
 * A pad short enough to be worth decoding: only a decoded buffer can overlap
 * with itself, which is the whole point of a pad hit twice in a row.
 */
type DecodedOneShot = {
  kind: "buffer";
  buffer: AudioBuffer;
  /** Shared by every overlapping instance of this slot, so slot volume affects all of them at once. */
  gainNode: GainNode;
  activeSources: Set<AudioBufferSourceNode>;
};

/**
 * A pad too long to decode, streamed from a media element for the same reason
 * music is — see Track.element. One instance at a time: a press restarts it
 * rather than layering a second copy on top, which is what a minutes-long
 * ambience wants anyway.
 */
type StreamedOneShot = {
  kind: "element";
  element: HTMLAudioElement;
  /** Set when the slot owns an object URL (local File) and must revoke it. */
  objectUrl: string | null;
  /** As Track.levelGain. */
  levelGain: GainNode | null;
};

type OneShotSlot = {
  name: string;
  volume: number;
  /** Applied to instances as they are triggered, and to those already in flight. */
  loop: boolean;
  playback: DecodedOneShot | StreamedOneShot;
};

type Listener = (state: EngineState) => void;

/** Step size for fades on an element's own volume, which has no automation to schedule. */
const FADE_STEP_MS = 25;

/**
 * Stands in for zero while a level ramps to it. Ramps move a multiplier on the
 * target, and nothing multiplied by zero starts out audible. At -80 dB the
 * difference can't be heard, and the real zero goes in once the ramp lands.
 */
const MIN_RAMP_TARGET = 0.0001;

/**
 * Amplitude of the keep-alive noise (see startKeepAlive): -80 dB, far below
 * anything audible yet loud enough to survive a lossy Bluetooth codec, which
 * would round anything near the 16-bit floor back down to silence.
 */
const KEEP_ALIVE_LEVEL = 0.0001;

/**
 * How long playback may sit waiting for data before the stream is taken to
 * have given out. A slow connection buffers for a second or two; a URL that
 * has run out never delivers at all.
 */
const STALL_RECOVER_MS = 8000;

/** Recoveries in a row before a track is left stopped. */
const MAX_RECOVERIES = 3;

/**
 * Every engine not yet torn down. One is made per scene visit, and music left
 * playing from one scene runs on under the next, so whether pausing an element
 * would cut something out is a question about all of them — see halt().
 */
const engines = new Set<AudioEngine>();

/** Bus every one-shot slot routes through, so they share one fader. */
export const ONESHOT_GROUP_ID = "oneshots";

/**
 * Past this length a one-shot streams instead of being decoded — the same trap
 * music slots already dodge (see Track.element). A pad is allowed to hold an
 * hour of tavern ambience, and decoding one to raw float PCM took the tab down
 * on iPad while desktop merely swallowed the gigabyte and carried on.
 *
 * Twenty seconds is well past anything a pad fires and expects to overlap with
 * itself, and it caps what a full bank of decoded pads can occupy.
 */
const MAX_DECODED_ONESHOT_SECONDS = 20;

/**
 * Resolves once the element knows what it is holding, so callers can surface a
 * real failure (bad URL, blocked by CORS, unsupported codec) instead of leaving
 * a silent slot behind.
 */
function awaitElementMetadata(element: HTMLAudioElement, name: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(element.error?.message ?? `Kunde inte ladda ${name}`));
    };
    const cleanup = () => {
      element.removeEventListener("loadedmetadata", onLoaded);
      element.removeEventListener("error", onError);
    };
    element.addEventListener("loadedmetadata", onLoaded);
    element.addEventListener("error", onError);
    element.load();
  });
}

/**
 * The quietest a media element is ever set to. Measured on iPad (Safari 27):
 * an element that is silent when playback starts — muted, or at volume 0 as a
 * fade in holds it — plays on audibly fine but reports a duration and position
 * of a ten-thousandth of a second, so the time left reads 00:00, seeks are
 * clamped to that sliver and a looping element rewinds to 0 over and over.
 * Desktop Safari doesn't do this. One thousandth (-60 dB) is inaudible under
 * any music worth playing, yet is not silence.
 */
const MIN_ELEMENT_VOLUME = 0.001;

/** `level` as a media element volume: clamped to 0-1, never quite silent. */
function elementVolume(level: number): number {
  return Math.min(1, Math.max(MIN_ELEMENT_VOLUME, level));
}

let fixedElementVolume: boolean | null = null;

/**
 * True where a media element's `volume` can't be set from script — iOS, where
 * it reads 1 whatever it is given. Music there played at full level no matter
 * the slider, and a fade "out" was full level for its whole length followed by
 * a cut.
 *
 * Trying it is not enough on its own: iOS 27 on an iPhone 16 Pro Max reads
 * back whatever volume it was given and still plays at full level. So any
 * Apple touch device counts too — iPadOS included, which passes itself off
 * as a Mac and gives itself away only by having a touch screen.
 */
function elementVolumeIsFixed(): boolean {
  if (fixedElementVolume === null) {
    const probe = new Audio();
    probe.volume = 0.5;
    const appleTouch =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    fixedElementVolume = probe.volume !== 0.5 || appleTouch;
  }
  return fixedElementVolume;
}

/** Smoothing for a routed element's level. A gain set outright clicks. */
const LEVEL_SMOOTHING_SECONDS = 0.015;

/** As above for a level changed during a fade: how long it takes to join the new ramp. */
const RAMP_JOIN_SECONDS = 0.03;

/** Straight lines a curved fade is scheduled as on a GainNode. */
const CURVE_SEGMENTS = 24;

/** How long past its end a fade waits for an audio clock that has stopped. */
const STOPPED_CLOCK_GRACE_MS = 1000;

/** The longest length seen for each element, for when it stops saying. */
const longestKnownDuration = new WeakMap<HTMLMediaElement, number>();

/**
 * An element's length in seconds, NaN while unknown. `duration` is the obvious
 * source but not a dependable one: on iPad it collapses to a sliver of a second
 * once a silent element starts playing (see MIN_ELEMENT_VOLUME, which is what
 * keeps that from happening), while `seekable` goes on spanning the whole file.
 * As a backstop, then: a file's length can't shrink underneath it, and nothing
 * can be seekable past its end, so the answer is the longest of `duration`,
 * the end of the last seekable range and every length seen before for this
 * element.
 */
function mediaDuration(element: HTMLMediaElement): number {
  const { duration, seekable } = element;
  let length = longestKnownDuration.get(element) ?? 0;
  if (Number.isFinite(duration)) length = Math.max(length, duration);
  if (seekable.length > 0) {
    const end = seekable.end(seekable.length - 1);
    if (Number.isFinite(end)) length = Math.max(length, end);
  }
  if (length <= 0) return NaN;
  longestKnownDuration.set(element, length);
  return length;
}

/** Frees whatever the browser has buffered for an element we are done with. */
function releaseElement(element: HTMLAudioElement): void {
  element.pause();
  // Dropping the src lets the browser release the buffered stream straight away.
  element.removeAttribute("src");
  element.load();
}

/**
 * Starts the graph again whenever something knocks it out. A notification,
 * Siri, a call or a Bluetooth speaker dropping its link puts the context in
 * "interrupted" or "suspended" on iOS, where all the music runs through it —
 * and nothing resumed it until the next track was started, so a track
 * already playing stayed silent until the page was reloaded.
 *
 * Tried as soon as the state changes, which is enough once an interruption
 * has ended; iOS can refuse a resume without a gesture, so the next tap
 * anywhere, and coming back to the tab, try again.
 */
function reviveAfterInterruptions(ctx: AudioContext): void {
  const revive = () => {
    const state: string = ctx.state;
    if (state !== "suspended" && state !== "interrupted") return;
    ctx.resume().then(
      () => debugLog(`ctx resumed → ${ctx.state}`),
      () => debugLog(`ctx resume refused in ${ctx.state}`),
    );
  };
  ctx.addEventListener("statechange", revive);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") revive();
    },
  );
  document.addEventListener("pointerdown", revive, { capture: true });
  document.addEventListener("keydown", revive, { capture: true });
}

/**
 * Holds the audio output open for as long as the page is open. Left alone,
 * the browser closes it shortly after the last element pauses; over
 * Bluetooth that also lets the link and the speaker go idle, so the next
 * track waited a second or more for them to wake and lost its opening.
 *
 * Faint noise rather than silence, because some speakers power their amp
 * down on digital zero even with the link still up. Straight to the
 * destination, not through master, so master at 0 can't switch it off.
 */
function startKeepAlive(ctx: AudioContext): void {
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = (Math.random() * 2 - 1) * KEEP_ALIVE_LEVEL;
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.connect(ctx.destination);
  // Runs for good: the context it plays in is never closed (see sharedContext).
  source.start();
}

let shared: AudioContext | null = null;

/**
 * The one AudioContext every engine plays through. Each scene visit gets an
 * engine of its own, and each used to make its own context, but on iOS over
 * Bluetooth creating or closing a context while music plays cuts it out for
 * about two seconds, like an element pausing (see AudioEngine.halt) — so the
 * last scene's music dropped out the moment the next scene loaded its tracks.
 * Made once, on first need, and never closed.
 */
function sharedContext(): AudioContext {
  if (!shared) {
    shared = new AudioContext();
    startKeepAlive(shared);
    reviveAfterInterruptions(shared);
    watchContext(shared);
    if (elementVolumeIsFixed()) {
      // Web Audio on iOS falls silent with the ringer switch, which a media
      // element never did — and with music routed through the graph, music
      // would now go with it. "playback" is what a media player asks for.
      const session = (navigator as Navigator & { audioSession?: { type: string } })
        .audioSession;
      if (session) session.type = "playback";
    }
  }
  // iOS adds "interrupted" (a call, another app taking the audio) to the
  // suspended state; either way only a resume brings it back.
  const state: string = shared.state;
  if (state === "suspended" || state === "interrupted") {
    void shared.resume();
  }
  return shared;
}

/**
 * Framework-agnostic Web Audio playback engine. Plays through the shared
 * AudioContext (see sharedContext), with a master GainNode of its own that
 * all tracks route through, one GainNode per track for independent volume
 * control, and playback state. UI/React state is derived
 * via subscribe() — this class holds no React state.
 *
 * Designed for a scene's music slots: multiple tracks can play concurrently,
 * each with its own fade in/out and volume, and can be crossfaded into one
 * another. One-shot slots are a separate, simpler concept: triggerOneShot()
 * always creates a new fire-and-forget source, so overlapping and rapid
 * re-triggering of the same slot just works. The engine itself has no fixed
 * slot limit — the 10/20-slots-per-scene rule lives in the data model, not
 * here.
 */
export class AudioEngine {
  private audioContext: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterVolume = 1;
  private tracks = new Map<string, Track>();
  private oneShots = new Map<string, OneShotSlot>();
  /**
   * A group is just a fader value. Only the one-shot bus needs a real GainNode,
   * since one-shots are the only thing still going through Web Audio; music
   * groups apply their volume as a multiplier on each element instead.
   */
  private groups = new Map<string, { gainNode: GainNode | null; volume: number }>();
  private listeners = new Set<Listener>();
  /** Set while disposeWithFade's ramp is running; see subscribe(). */
  private pendingDisposeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Set while dispose() is held off because music in another engine still plays. */
  private retiring = false;

  constructor() {
    engines.add(this);
  }

  /**
   * The shared context (see sharedContext), with this engine's master bus
   * hung off it the first time it is asked for.
   */
  private ensureContext(): AudioContext {
    const ctx = sharedContext();
    if (!this.audioContext) {
      this.audioContext = ctx;
      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;
      this.masterGain.connect(ctx.destination);
    }
    return ctx;
  }

  /**
   * Gives a media element a GainNode of its own to carry its level, where the
   * element's `volume` won't (see elementVolumeIsFixed); null everywhere else,
   * which keeps the element out of the graph as before.
   *
   * The node goes straight to the destination, not through master: the level
   * it is given already has every fader folded in, as element.volume does.
   * The element must have been loaded with crossOrigin set, or the graph
   * receives it as tainted media and plays silence.
   */
  private routeElement(element: HTMLAudioElement, level: number): GainNode | null {
    if (!elementVolumeIsFixed()) return null;
    const ctx = this.ensureContext();
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, level);
    ctx.createMediaElementSource(element).connect(gain);
    gain.connect(ctx.destination);
    return gain;
  }

  /** Sets a media element's level through whichever of the two carries it. */
  private setElementLevel(
    element: HTMLAudioElement,
    levelGain: GainNode | null,
    level: number,
  ): void {
    if (levelGain && this.audioContext) {
      levelGain.gain.setTargetAtTime(
        Math.max(0, level),
        this.audioContext.currentTime,
        LEVEL_SMOOTHING_SECONDS,
      );
      return;
    }
    element.volume = elementVolume(level);
  }

  /**
   * Brings the graph up on every play, routed element or not. A routed element
   * plays into the graph, so it has to be running; any other still needs the
   * keep-alive it carries (see startKeepAlive). Browsers only let the graph
   * start from a user gesture, which is where every play comes from.
   */
  private wakeGraph(): void {
    this.ensureContext();
  }

  private getTrack(id: string): Track {
    const track = this.tracks.get(id);
    if (!track) throw new Error(`Unknown track: ${id}`);
    return track;
  }

  /**
   * The track `element` plays for, if any slot still holds it. Looked up by the
   * element rather than by the id it was loaded under, because a track keeps
   * its element when it moves to another slot (see swapTracks).
   */
  private trackOf(element: HTMLAudioElement): Track | undefined {
    for (const track of this.tracks.values()) {
      if (track.element === element) return track;
    }
    return undefined;
  }

  /** The slot id holding `track` right now, or null once it has been removed. */
  private idOf(track: Track): string | null {
    for (const [id, candidate] of this.tracks) {
      if (candidate === track) return id;
    }
    return null;
  }

  private getOneShotSlot(id: string): OneShotSlot {
    const slot = this.oneShots.get(id);
    if (!slot) throw new Error(`Unknown one-shot slot: ${id}`);
    return slot;
  }

  /** Registers a group's fader without pulling an AudioContext into existence. */
  private ensureGroup(groupId: string): { gainNode: GainNode | null; volume: number } {
    let group = this.groups.get(groupId);
    if (!group) {
      group = { gainNode: null, volume: 1 };
      this.groups.set(groupId, group);
    }
    return group;
  }

  /** The one-shot bus is the only group backed by a real node. */
  private ensureGroupGain(groupId: string): GainNode {
    const ctx = this.ensureContext();
    const group = this.ensureGroup(groupId);
    if (!group.gainNode) {
      group.gainNode = ctx.createGain();
      group.gainNode.gain.value = group.volume;
      group.gainNode.connect(this.masterGain!);
    }
    return group.gainNode;
  }

  /** Collapses every fader that applies to a music track into the one level the element plays at. */
  private applyTrackVolume(track: Track): void {
    this.syncFade(track);
    if (track.fade && track.levelGain && this.audioContext) {
      this.scheduleFade(track, track.fade, track.levelGain.gain, this.audioContext.currentTime);
      return;
    }
    if (track.levelGain && this.audioContext) {
      // Whatever is left of a ramp would otherwise play on under the new level.
      const { gain } = track.levelGain;
      const now = this.audioContext.currentTime;
      const held = this.heldLevel(track, gain);
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(held, now);
    }
    this.setElementLevel(track.element, track.levelGain, this.trackLevel(track));
  }

  private trackLevel(track: Track, fadeGain = track.fadeGain): number {
    const groupVolume = this.groups.get(track.groupId)?.volume ?? 1;
    if (track.parkedAt !== null) return 0;
    return track.muted ? 0 : track.volume * fadeGain * groupVolume * this.masterVolume;
  }

  /**
   * What a track's fades are timed by, in seconds. A routed track's ramp is
   * scheduled on the audio clock, so that is the clock to read it by; any other
   * is stepped from here, and the audio clock could stand still under it.
   */
  private fadeClock(track: Track): number {
    return track.levelGain && this.audioContext
      ? this.audioContext.currentTime
      : performance.now() / 1000;
  }

  /** How much of `fade` is done at `time`, 0-1, along its curve. */
  private fadeProgress(fade: Fade, time: number): number {
    const progress = Math.min(1, Math.max(0, (time - fade.startedAt) / fade.seconds));
    // Perceived loudness tracks roughly the square of amplitude, so an
    // "exponential" fade eases the amplitude rather than moving it linearly.
    return fade.curve === "exponential" ? progress * progress : progress;
  }

  /** Brings fadeGain and light up to this moment, so that whoever reads them turns from there. */
  private syncFade(track: Track): void {
    const { fade } = track;
    if (!fade) return;
    const shaped = this.fadeProgress(fade, this.fadeClock(track));
    track.fadeGain = fade.gainFrom + (fade.gainTo - fade.gainFrom) * shaped;
    track.light = fade.lightFrom + (fade.lightTo - fade.lightFrom) * shaped;
  }

  /**
   * Where a routed track's level stands, for the next change to go on from.
   * Coming in from silence it starts at silence: what the node last held may be
   * the level from before the track was stopped, and would be heard as a blip.
   */
  private heldLevel(track: Track, gain: AudioParam): number {
    return track.fadeGain === 0 ? 0 : gain.value;
  }

  /**
   * Hands what is left of a fade to the audio clock, from the level now heard.
   * Done once per fade, and again when a fader moves during it. Every fader is
   * folded into this one ramp: on nodes of their own, a mix that changes level
   * and fade at once would have one of them arrive before the other.
   */
  private scheduleFade(track: Track, fade: Fade, gain: AudioParam, now: number): void {
    const levelAt = (time: number) => {
      const shaped = this.fadeProgress(fade, time);
      return this.trackLevel(track, fade.gainFrom + (fade.gainTo - fade.gainFrom) * shaped);
    };
    const end = fade.startedAt + fade.seconds;
    const held = this.heldLevel(track, gain);
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(held, now);
    const join = Math.min(now + RAMP_JOIN_SECONDS, Math.max(end, now + 0.001));
    gain.linearRampToValueAtTime(levelAt(join), join);
    const segments = fade.curve === "exponential" ? CURVE_SEGMENTS : 1;
    for (let i = 1; i <= segments && join < end; i++) {
      const time = join + ((end - join) * i) / segments;
      gain.linearRampToValueAtTime(levelAt(time), time);
    }
  }

  /** Ends whatever fade a track has in flight, where it stands — a running ramp, or one still waiting to start. */
  private clearFade(track: Track): void {
    if (track.fade) {
      this.syncFade(track);
      clearInterval(track.fade.timer);
      track.fade = null;
    }
    if (track.cancelPendingFade) {
      const cancel = track.cancelPendingFade;
      track.cancelPendingFade = null;
      cancel();
    }
  }

  /** On its way to silence. */
  private isFadingOut(track: Track): boolean {
    return track.fade !== null && track.fade.lightTo === 0;
  }

  /** Asked to play and not yet heard. */
  private isStarting(track: Track): boolean {
    return track.cancelPendingFade !== null && this.isRunning(track);
  }

  /** Nothing is going to play, so the slot must not be left silenced behind a fade that will never run. */
  private failStart(track: Track): void {
    if (!track.cancelPendingFade) return;
    this.clearFade(track);
    track.fadeGain = 1;
    this.applyTrackVolume(track);
  }

  /**
   * How lit a track's card should be right now. Like getPosition, read at
   * whatever rate the UI draws rather than announced. Off one clock with the
   * sound, so a page back from the background is right at once.
   */
  getFadeLight(id: string): FadeLight {
    const track = this.tracks.get(id);
    if (!track || !this.isRunning(track) || this.isStarting(track) || track.element.error) {
      return { value: 0, target: 0 };
    }
    this.syncFade(track);
    return { value: track.light, target: track.fade?.lightTo ?? track.light };
  }

  private notify(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) listener(snapshot);
  }

  subscribe(listener: Listener): () => void {
    // A new subscriber means the engine is wanted after all — React's
    // development double-mount unsubscribes and resubscribes the same engine,
    // and a teardown scheduled in between would land on a live one.
    if (this.pendingDisposeTimer !== null) {
      clearTimeout(this.pendingDisposeTimer);
      this.pendingDisposeTimer = null;
      for (const track of this.tracks.values()) {
        this.clearFade(track);
        track.fadeGain = 1;
        track.light = 1;
        this.applyTrackVolume(track);
      }
    }
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  getState(): EngineState {
    const tracks: Record<string, TrackState> = {};
    for (const [id, track] of this.tracks) {
      tracks[id] = {
        id,
        name: track.name,
        // The UI treats 0 as "not known yet".
        duration: mediaDuration(track.element) || 0,
        isPlaying: this.isRunning(track) && !track.element.ended,
        loop: track.element.loop,
        volume: track.volume,
        muted: track.muted,
        fading: track.fade !== null || track.cancelPendingFade !== null,
        starting: this.isStarting(track),
        fadingOut: this.isFadingOut(track),
        failed: track.element.error !== null,
      };
    }
    const oneShots: Record<string, OneShotState> = {};
    for (const [id, slot] of this.oneShots) {
      const playback = slot.playback;
      oneShots[id] = {
        id,
        name: slot.name,
        duration:
          playback.kind === "buffer"
            ? playback.buffer.duration
            : // The UI treats 0 as "not known yet".
              mediaDuration(playback.element) || 0,
        volume: slot.volume,
        loop: slot.loop,
        activeCount:
          playback.kind === "buffer"
            ? playback.activeSources.size
            : // A streamed pad has exactly one instance, so it is playing or it isn't.
              !playback.element.paused && !playback.element.ended
              ? 1
              : 0,
      };
    }

    const groups: Record<string, GroupState> = {};
    for (const [id, group] of this.groups) {
      groups[id] = { volume: group.volume };
    }

    return { tracks, oneShots, masterVolume: this.masterVolume, groups };
  }

  /**
   * Streams `url` into a music slot. Resolves once the element has metadata, so
   * callers can surface a real failure (bad URL, blocked by CORS, unsupported
   * codec) instead of leaving a silent slot behind.
   */
  async loadTrack(
    id: string,
    name: string,
    url: string,
    groupId: string,
    options: {
      volume?: number;
      loop?: boolean;
      objectUrl?: string | null;
      sourceKey?: string | null;
      renewUrl?: RenewUrl | null;
    } = {},
  ): Promise<void> {
    // Music repeats unless told otherwise: a track that falls silent mid-session
    // is the surprise, not one that keeps going.
    const {
      volume: initialVolume = 1,
      loop = true,
      objectUrl = null,
      sourceKey = null,
      renewUrl = null,
    } = options;
    const element = new Audio();
    // Only an element that will enter the Web Audio graph needs CORS (see
    // routeElement); plain <audio> playback needs none, so nothing else asks.
    if (elementVolumeIsFixed()) element.crossOrigin = "anonymous";
    element.preload = "auto";
    // Set before the source is live so a slot restored as looping loops from its
    // very first play, not only once someone touches the toggle.
    element.loop = loop;
    element.src = url;

    try {
      await awaitElementMetadata(element, name);
    } catch (err) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      throw err;
    }

    this.ensureGroup(groupId);

    // A looping element normally restarts itself and never fires "ended" at all,
    // but it does end when the browser can't pin the media's duration down (a
    // stream without a usable length, a file whose metadata says nothing). Winding
    // it back by hand means "loop på" holds in that case too. Otherwise this just
    // keeps the UI honest about a track that reached its end on its own.
    element.addEventListener("ended", () => {
      const current = this.trackOf(element);
      // Only for the track this element still belongs to — a reassigned slot's
      // old element must not drag the new one's playback along with it.
      if (current && element.loop) {
        // A source that can't seek (no byte-range support) ignores the rewind,
        // so reload it instead — that starts from 0 without seeking at all.
        if (element.seekable.length === 0) element.load();
        else element.currentTime = 0;
        // A parked track keeps running silently; starting it properly would
        // unpark it and bring it back in.
        if (current.parkedAt !== null) void element.play().catch(() => this.notify());
        else this.startElement(current);
      }
      // Running out pauses the element without going through halt(), so a
      // renewed URL has to be picked up here as well. Left waiting, the next
      // play would start on the old one, and go on doing so until a reload.
      if (current && !element.loop) this.takePendingUrl(current);
      // A track that ran out may have been the last one anyone could hear.
      if (current) this.releaseParkedIfAlone();
      this.notify();
    });

    // The length can change after "loadedmetadata" — on iPad it drops to 0 once
    // playback starts (see mediaDuration). It is read off the element on every
    // notify, so the scrubber and the time left just need telling when it does.
    element.addEventListener("durationchange", () => {
      if (this.trackOf(element)) this.notify();
    });

    // Past this point a failure is the stream giving out under a loaded track —
    // most often its signed URL running out mid-session. Left alone the track
    // just stops, and play does nothing until the page is reloaded.
    element.addEventListener("error", () => {
      const current = this.trackOf(element);
      if (!current) return;
      void this.recover(current);
      this.notify();
    });
    element.addEventListener("waiting", () => {
      const current = this.trackOf(element);
      if (!current || current.stallTimer !== null) return;
      current.stallTimer = setTimeout(() => {
        current.stallTimer = null;
        if (!element.paused && element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
          void this.recover(current);
        }
      }, STALL_RECOVER_MS);
    });
    for (const type of ["playing", "pause"] as const) {
      element.addEventListener(type, () => {
        const current = this.trackOf(element);
        if (!current) return;
        if (current.stallTimer !== null) {
          clearTimeout(current.stallTimer);
          current.stallTimer = null;
        }
        if (type === "playing") current.recoveries = 0;
      });
    }

    // Checked right before committing (not before the await above) so that if two
    // loads for the same slot overlap — e.g. a retry click racing the initial load —
    // whichever resolves last still tears down whatever the other one left behind,
    // even if that track had already started playing in the meantime.
    if (this.tracks.has(id)) this.removeTrack(id);
    const track: Track = {
      name,
      element,
      groupId,
      muted: false,
      volume: Math.min(1, Math.max(0, initialVolume)),
      fadeGain: 1,
      light: 0,
      fade: null,
      cancelPendingFade: null,
      objectUrl,
      sourceKey,
      levelGain: null,
      parkedAt: null,
      renewUrl,
      renewTimer: null,
      pendingUrl: null,
      urlSetAt: Date.now(),
      stallTimer: null,
      recoveries: 0,
    };
    track.levelGain = this.routeElement(element, this.trackLevel(track));
    watchElement(id, element);
    if (track.levelGain && this.audioContext) tapLevel(id, this.audioContext, track.levelGain);
    this.applyTrackVolume(track);
    if (renewUrl) {
      track.renewTimer = setInterval(() => void this.renewSource(track), renewUrl.everyMs);
    }
    this.tracks.set(id, track);
    this.notify();
  }

  /**
   * Fetches a fresh URL ahead of the old one running out. A paused track takes
   * it at once, which nobody hears. A running one keeps streaming on the old
   * URL until it is really paused: changing an element's source pauses it, and
   * on iOS over Bluetooth that cuts every other track out too (see halt()).
   */
  private async renewSource(track: Track): Promise<void> {
    if (!track.renewUrl) return;
    const url = await track.renewUrl.resolve().catch(() => null);
    if (!url || this.idOf(track) === null) return;
    debugLog(`renew ${track.name} paused=${track.element.paused}`);
    if (track.element.paused) this.swapSource(track, url);
    else track.pendingUrl = url;
  }

  /** Swaps in a renewed URL now that the element is paused, if one is waiting. */
  private takePendingUrl(track: Track): void {
    if (track.pendingUrl && track.element.paused) this.swapSource(track, track.pendingUrl);
  }

  /**
   * Replaces a URL that has missed its renewals as the track starts. Timers
   * stand still while an iPad sleeps, so a track can be started on a URL that
   * ran out long ago — and Safari on iOS then neither fires "error" nor
   * "waiting", it retries the dead URL forever, silent at 0:00, which leaves
   * recover() nothing to react to.
   */
  private async refreshIfStale(track: Track): Promise<void> {
    const { renewUrl } = track;
    if (!renewUrl || Date.now() - track.urlSetAt < renewUrl.everyMs * 2) return;
    const staleSince = track.urlSetAt;
    // Not pendingUrl: that one slept through its renewals just the same.
    const url = await renewUrl.resolve().catch(() => null);
    // Gone, or already given a newer URL, while this one was being fetched.
    const current = this.idOf(track) !== null;
    if (!url || !current || track.urlSetAt !== staleSince) return;
    debugLog(`refresh stale ${track.name}`);
    this.swapSource(track, url);
  }

  /**
   * Brings a track back after its stream gave out: a fresh URL, the same
   * position, and playing again if it was. Gives up after a few tries in a
   * row, for a file that has really gone.
   */
  private async recover(track: Track): Promise<void> {
    if (!track.renewUrl || track.recoveries >= MAX_RECOVERIES) return;
    track.recoveries++;
    debugLog(`recover ${track.name} try=${track.recoveries}`);
    const url =
      track.pendingUrl ?? (await track.renewUrl.resolve().catch(() => null));
    if (!url || this.idOf(track) === null) return;
    this.swapSource(track, url);
  }

  /** Points the element at `url` and picks up where it was — same position, playing if it was. */
  private swapSource(track: Track, url: string): void {
    const element = track.element;
    // A parked track keeps its position in parkedAt; its element's own is moot.
    // One that has run out starts over: play() only rewinds an element that
    // says it has ended, and put back at its old end on a new source it no
    // longer does — it plays the last few milliseconds and stops again.
    const position = track.parkedAt ?? (element.ended ? 0 : element.currentTime);
    const resume = !element.paused;
    track.pendingUrl = null;
    track.urlSetAt = Date.now();
    const onLoaded = () => {
      element.removeEventListener("loadedmetadata", onLoaded);
      element.currentTime = position;
      if (!resume) return;
      void element.play().catch(() => {
        this.failStart(track);
        this.notify();
      });
    };
    element.addEventListener("loadedmetadata", onLoaded);
    element.src = url;
  }

  /**
   * Loads `url` into a one-shot pad, decoding it only if it is short enough to
   * be worth holding as raw samples — see MAX_DECODED_ONESHOT_SECONDS. The
   * length is read off a media element first precisely so that an oversized
   * file is never passed to decodeAudioData at all: by the time decoding runs
   * out of memory, the tab is already gone.
   */
  async loadOneShot(
    id: string,
    name: string,
    url: string,
    options: { volume?: number; loop?: boolean; objectUrl?: string | null } = {},
  ): Promise<void> {
    const { loop = false, objectUrl = null } = options;
    const volume = Math.min(1, Math.max(0, options.volume ?? 1));

    const element = new Audio();
    // A long pad keeps this element as its player, and on iOS routes it into
    // the graph — which needs it loaded with CORS from the start.
    if (elementVolumeIsFixed()) element.crossOrigin = "anonymous";
    // Metadata only for now: the whole point is to learn the length before
    // committing to pulling the file down, let alone decoding it.
    element.preload = "metadata";
    element.src = url;
    try {
      await awaitElementMetadata(element, name);
    } catch (err) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      throw err;
    }

    // An unknown length is treated as "too long": a file whose metadata says
    // nothing about its duration is exactly the kind we must not decode blind.
    const duration = mediaDuration(element);
    if (!Number.isFinite(duration) || duration > MAX_DECODED_ONESHOT_SECONDS) {
      this.commitStreamedOneShot(id, name, element, { volume, loop, objectUrl });
      return;
    }

    let buffer: AudioBuffer;
    try {
      // Reloaded rather than read from cache, because the probe above has just
      // left an entry this fetch must not be given. A media element requests
      // without an Origin header, and R2 answers such a request with neither
      // Access-Control-Allow-Origin nor Vary: Origin — so what it leaves in the
      // cache looks, to the cache, like something a CORS request may reuse.
      // This fetch is a CORS request: handed that entry it fails the origin
      // check and throws before the file is ever read, which surfaced as a pad
      // stuck on "Fel" for every one-shot short enough to be decoded at all.
      const res = await fetch(url, { cache: "reload" });
      if (!res.ok) throw new Error(`Kunde inte hämta ${name} (${res.status})`);
      buffer = await this.ensureContext().decodeAudioData(await res.arrayBuffer());
    } catch (err) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      throw err;
    } finally {
      // The probe has done its job either way; the decoded buffer is the source now.
      releaseElement(element);
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl);

    const ctx = this.ensureContext();
    const gainNode = ctx.createGain();
    gainNode.gain.value = volume;
    // Routed through a shared bus rather than straight to master, so one-shots
    // can be faded as a group independently of the music columns.
    gainNode.connect(this.ensureGroupGain(ONESHOT_GROUP_ID));
    // Same replace-in-place rule as loadTrack: checked right before committing so an
    // overlapping load for the same slot can't silently orphan an already-triggered slot.
    if (this.oneShots.has(id)) this.removeOneShotSlot(id);
    this.oneShots.set(id, {
      name,
      volume,
      loop,
      playback: { kind: "buffer", buffer, gainNode, activeSources: new Set() },
    });
    this.notify();
  }

  /** Keeps the probe element as the pad's player rather than throwing it away. */
  private commitStreamedOneShot(
    id: string,
    name: string,
    element: HTMLAudioElement,
    options: { volume: number; loop: boolean; objectUrl: string | null },
  ): void {
    element.preload = "auto";
    element.loop = options.loop;

    // A looping element normally restarts itself and never fires "ended" at
    // all, but it does end when the browser can't pin the media's duration
    // down — which is one of the two ways a pad lands on this path to begin
    // with. Winding it back by hand means "loop på" holds in that case too.
    element.addEventListener("ended", () => {
      const current = this.oneShots.get(id);
      // Only for the pad this element still belongs to — a reassigned slot's
      // old element must not drag the new one's playback along with it.
      if (current?.playback.kind === "element" && current.playback.element === element) {
        if (current.loop) {
          element.currentTime = 0;
          void element.play().catch(() => this.notify());
        }
      }
      this.notify();
    });

    // As for a music track: a length the browser only pins down after metadata.
    element.addEventListener("durationchange", () => {
      const current = this.oneShots.get(id);
      if (current?.playback.kind === "element" && current.playback.element === element) {
        this.notify();
      }
    });

    // The bus fader is a real GainNode only decoded pads pass through, so a
    // streamed one folds group and master into its own level instead.
    this.ensureGroup(ONESHOT_GROUP_ID);
    if (this.oneShots.has(id)) this.removeOneShotSlot(id);
    const playback: StreamedOneShot = {
      kind: "element",
      element,
      objectUrl: options.objectUrl,
      levelGain: null,
    };
    const slot: OneShotSlot = { name, volume: options.volume, loop: options.loop, playback };
    playback.levelGain = this.routeElement(element, this.oneShotLevel(slot));
    this.applyOneShotVolume(slot);
    this.oneShots.set(id, slot);
    this.notify();
  }

  /** Collapses every fader that applies to a streamed pad into the element's own volume. */
  private applyOneShotVolume(slot: OneShotSlot): void {
    if (slot.playback.kind !== "element") return;
    this.setElementLevel(slot.playback.element, slot.playback.levelGain, this.oneShotLevel(slot));
  }

  private oneShotLevel(slot: OneShotSlot): number {
    const groupVolume = this.groups.get(ONESHOT_GROUP_ID)?.volume ?? 1;
    return slot.volume * groupVolume * this.masterVolume;
  }

  /**
   * Fires the slot's sound. A decoded pad gets a brand-new, independent
   * instance and never touches those already in flight — repeated triggers
   * (even of the same slot, even before the previous instance finished)
   * overlap freely and each cleans itself up via onended. A streamed pad has
   * only its one element to give, so a press restarts it instead.
   *
   * A looping slot's instance never ends on its own; stopOneShot is what ends
   * it, which is what the pad's second press does.
   */
  triggerOneShot(id: string): void {
    const slot = this.getOneShotSlot(id);
    if (slot.playback.kind === "element") {
      // One instance, so a press restarts the sound instead of layering another
      // copy over it — the only thing a streamed pad can offer, and what a
      // minutes-long ambience wants regardless.
      const { element } = slot.playback;
      this.wakeGraph();
      element.loop = slot.loop;
      element.currentTime = 0;
      void element.play().catch(() => this.notify());
      this.notify();
      return;
    }

    const { buffer, gainNode, activeSources } = slot.playback;
    const ctx = this.ensureContext();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = slot.loop;
    source.connect(gainNode);
    activeSources.add(source);
    source.onended = () => {
      activeSources.delete(source);
      source.disconnect();
      this.notify();
    };
    source.start(0);
    this.notify();
  }

  /** Stops every instance of this one-shot slot currently in flight, without discarding the slot itself. */
  stopOneShot(id: string): void {
    const slot = this.getOneShotSlot(id);
    if (slot.playback.kind === "element") {
      slot.playback.element.pause();
      slot.playback.element.currentTime = 0;
      this.notify();
      return;
    }
    for (const source of slot.playback.activeSources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    slot.playback.activeSources.clear();
    this.notify();
  }

  /** Volume applied to every current and future instance of this one-shot slot. */
  setOneShotVolume(id: string, volume: number, live = false): void {
    const slot = this.getOneShotSlot(id);
    const clamped = Math.min(1, Math.max(0, volume));
    slot.volume = clamped;
    if (slot.playback.kind === "element") {
      this.applyOneShotVolume(slot);
    } else {
      slot.playback.gainNode.gain.setValueAtTime(clamped, this.ensureContext().currentTime);
    }
    if (!live) this.notify();
  }

  /**
   * Turns looping on or off for this slot. Applied to instances already
   * playing as well: turning it off mid-loop lets the sound finish its current
   * pass and stop by itself, which is gentler than cutting it, and turning it
   * on catches a sound that is still running.
   */
  setOneShotLoop(id: string, loop: boolean): void {
    const slot = this.getOneShotSlot(id);
    slot.loop = loop;
    if (slot.playback.kind === "element") {
      slot.playback.element.loop = loop;
    } else {
      for (const source of slot.playback.activeSources) source.loop = loop;
    }
    this.notify();
  }

  removeOneShotSlot(id: string): void {
    const slot = this.oneShots.get(id);
    if (!slot) return;
    if (slot.playback.kind === "element") {
      releaseElement(slot.playback.element);
      slot.playback.levelGain?.disconnect();
      if (slot.playback.objectUrl) URL.revokeObjectURL(slot.playback.objectUrl);
    } else {
      for (const source of slot.playback.activeSources) {
        source.onended = null;
        source.stop();
        source.disconnect();
      }
      slot.playback.activeSources.clear();
      slot.playback.gainNode.disconnect();
    }
    this.oneShots.delete(id);
    this.notify();
  }

  /**
   * Starts the element, tolerating the autoplay rejection browsers raise off-gesture.
   *
   * `onStarted` runs when the first sample is actually audible, which is not
   * when play() is called: a track the browser still has to buffer — ten slots
   * of streamed music compete for connections, so "preload" is no guarantee —
   * can take a second or more to come in. Both the `playing` event and play()'s
   * own promise mark that moment; whichever lands first wins. Without it the
   * element is only set going again, fade and light as they were.
   */
  private startElement(track: Track, onStarted?: () => void): void {
    this.wakeGraph();
    if (track.parkedAt !== null) {
      // Already running, so play() below resolves at once and the track is
      // audible as soon as its level comes back.
      debugLog(`unpark ${track.name}`);
      track.element.currentTime = track.parkedAt;
      track.parkedAt = null;
      this.applyTrackVolume(track);
    }
    if (!onStarted) {
      void track.element.play().catch(() => this.notify());
      void this.refreshIfStale(track);
      return;
    }

    const element = track.element;
    let settled = false;
    const started = () => {
      if (settled) return;
      settled = true;
      element.removeEventListener("playing", started);
      track.cancelPendingFade = null;
      onStarted();
    };

    track.cancelPendingFade = () => {
      settled = true;
      element.removeEventListener("playing", started);
    };
    element.addEventListener("playing", started);

    void element.play().then(started, (err: unknown) => {
      if (settled) return;
      // A fresh URL went in under it (see refreshIfStale), or is about to (see
      // recover). The element starts again by itself on that one, and "playing"
      // says when.
      if (element.error || (err instanceof DOMException && err.name === "AbortError")) return;
      this.failStart(track);
      this.notify();
    });
    void this.refreshIfStale(track);
  }

  /**
   * Ramps a track's fade multiplier to `target` over `durationMs`, then runs
   * `onDone`. A routed track's ramp is scheduled on the audio clock in one go.
   * Any other is stepped from a timer, because an element's `volume` is a plain
   * property with no automation of its own; FADE_STEP_MS is well below the
   * threshold where a level change becomes audible as a step. Either way the
   * timer is what sees the ramp land.
   */
  private rampFade(
    track: Track,
    target: 0 | 1,
    durationMs: number,
    curve: FadeCurve,
    onDone?: () => void,
  ): void {
    this.clearFade(track);
    const land = () => {
      this.clearFade(track);
      track.fadeGain = target;
      track.light = target;
      this.applyTrackVolume(track);
      onDone?.();
      this.notify();
    };
    if (!(durationMs > 0)) {
      land();
      return;
    }

    const fade: Fade = {
      gainFrom: track.fadeGain,
      gainTo: target,
      lightFrom: track.light,
      lightTo: target,
      startedAt: this.fadeClock(track),
      seconds: durationMs / 1000,
      curve,
      giveUpAt: performance.now() + durationMs + STOPPED_CLOCK_GRACE_MS,
      timer: setInterval(() => {
        const clockStopped =
          track.levelGain !== null &&
          this.audioContext?.state !== "running" &&
          performance.now() >= fade.giveUpAt;
        if (clockStopped || this.fadeClock(track) >= fade.startedAt + fade.seconds) land();
        else if (!track.levelGain) this.applyTrackVolume(track);
      }, FADE_STEP_MS),
    };
    track.fade = fade;
    this.applyTrackVolume(track);
    this.notify();
  }

  /** Playing as far as anyone can hear — a parked track's element runs, but it doesn't count. */
  private isRunning(track: Track): boolean {
    return track.parkedAt === null && !track.element.paused;
  }

  /**
   * Pauses a track, or stops it with `rewind`. On iOS over Bluetooth, an
   * element pausing while another plays cut everything out for about two
   * seconds — WebKit reconfigures the audio session whenever the set of
   * playing media changes, and a Bluetooth route takes that long to come back.
   * So where the element's level is a real GainNode, and so can be true
   * silence, a track halted under another one is parked instead: it keeps
   * running at zero, and is only really paused once nothing else is audible
   * (see releaseParkedIfAlone), when a dropout has nothing left to cut.
   */
  private halt(track: Track, rewind: boolean): void {
    const position = rewind ? 0 : track.element.currentTime;
    if (track.parkedAt !== null) {
      track.parkedAt = position;
      return;
    }
    // Any engine counts: music left playing from the last scene runs in an
    // engine of its own, and it cuts out just the same.
    const anotherRunning = [...engines].some((engine) => engine.hasRunningTrack(track));
    debugLog(
      `halt ${track.name} rewind=${rewind} gain=${track.levelGain !== null} other=${anotherRunning} paused=${track.element.paused}`,
    );
    if (track.levelGain && anotherRunning && !track.element.paused) {
      debugLog(`park ${track.name}`);
      track.parkedAt = position;
      this.applyTrackVolume(track);
      return;
    }
    track.element.pause();
    if (rewind) track.element.currentTime = 0;
    this.takePendingUrl(track);
    this.releaseParkedIfAlone();
  }

  /** True while any track of this engine other than `except` is running. */
  private hasRunningTrack(except?: Track): boolean {
    for (const track of this.tracks.values()) {
      if (track !== except && this.isRunning(track)) return true;
    }
    return false;
  }

  /**
   * Once no track in any engine is left running to cut out, really pauses
   * every parked track and finishes tearing down every engine that retired
   * (see dispose) — in every engine, not just this one.
   */
  private releaseParkedIfAlone(): void {
    const all = [...engines];
    if (all.some((engine) => engine.hasRunningTrack())) return;
    for (const engine of all) {
      if (engine.retiring) {
        engine.retiring = false;
        debugLog("retired engine torn down");
        engine.dispose();
      } else {
        engine.releaseParked();
      }
    }
  }

  private releaseParked(): void {
    for (const track of this.tracks.values()) {
      if (track.parkedAt === null) continue;
      const position = track.parkedAt;
      debugLog(`release parked ${track.name}`);
      track.parkedAt = null;
      track.element.pause();
      track.element.currentTime = position;
      this.applyTrackVolume(track);
      this.takePendingUrl(track);
    }
  }

  play(id: string): void {
    const track = this.getTrack(id);
    if (this.isRunning(track)) {
      // Still sounding, but on its way out: asked for again, it stays.
      if (this.isFadingOut(track)) this.fadeIn(id, 0);
      return;
    }
    this.clearFade(track);
    this.startAtFullLevel(track);
    this.notify();
  }

  /** An instant start, undoing any fade left behind. Lit once it is heard, like any other. */
  private startAtFullLevel(track: Track): void {
    track.fadeGain = 1;
    track.light = 0;
    this.applyTrackVolume(track);
    this.startElement(track, () => {
      track.light = 1;
      this.notify();
    });
  }

  pause(id: string): void {
    const track = this.getTrack(id);
    this.clearFade(track);
    if (!this.isRunning(track)) return;
    this.halt(track, false);
    this.notify();
  }

  stop(id: string): void {
    const track = this.getTrack(id);
    this.clearFade(track);
    this.halt(track, true);
    track.fadeGain = 1;
    this.applyTrackVolume(track);
    this.notify();
  }

  /**
   * Current playback position in seconds. Deliberately not part of EngineState —
   * it advances continuously, so callers poll it at whatever rate their UI needs
   * instead of every listener re-rendering on each frame.
   */
  getPosition(id: string): number {
    const track = this.tracks.get(id);
    if (!track) return 0;
    return track.parkedAt ?? track.element.currentTime;
  }

  /** Jumps to `positionSeconds`; gain, fades, mute and loop are unaffected. */
  seek(id: string, positionSeconds: number): void {
    const track = this.getTrack(id);
    const duration = mediaDuration(track.element);
    if (!Number.isFinite(duration)) return;
    let position = Math.min(Math.max(0, positionSeconds), duration);

    if (position >= duration) {
      // Landing exactly on the end wraps a looping track; for a one-shot play
      // it means "finished", which stop() already models.
      if (!track.element.loop) {
        this.stop(id);
        return;
      }
      position = 0;
    }

    // A parked track's element runs on; where it is matters only once it's back.
    if (track.parkedAt !== null) track.parkedAt = position;
    else track.element.currentTime = position;
    this.notify();
  }

  /**
   * Starts (if stopped) or turns up (if already playing) a track, ramping
   * its gain up to `targetVolume` (default: the track's current volume)
   * over `durationMs`.
   */
  fadeIn(
    id: string,
    durationMs: number,
    options: { targetVolume?: number; curve?: FadeCurve } = {},
  ): void {
    const track = this.getTrack(id);
    const target = options.targetVolume ?? track.volume;
    const curve = options.curve ?? "linear";

    const silent = !this.isRunning(track) || this.isStarting(track);
    this.clearFade(track);
    // From the level being heard, whatever mix of volume and fade it came from.
    const level = track.volume * track.fadeGain;

    if (silent) {
      track.volume = target;
      track.fadeGain = 0;
      track.light = 0;
      this.applyTrackVolume(track);
      // Held at silence until playback really begins. Ramping from here instead
      // would spend the buffering wait fading up nothing, and the track would
      // arrive already half way in — the reason a fade in could go unheard
      // while the fade out, on a track long since playing, rang out in full.
      this.startElement(track, () => this.rampFade(track, 1, durationMs, curve));
      this.notify();
      return;
    }

    this.glideTo(track, level, target, 1, durationMs, curve);
    this.notify();
  }

  /**
   * Takes a running track from `level` — as heard, before bus and master — to
   * `volume`, or to silence under that volume when `gain` is 0. The slider's
   * value changes at once; only the sound takes its time.
   */
  private glideTo(
    track: Track,
    level: number,
    volume: number,
    gain: 0 | 1,
    durationMs: number,
    curve: FadeCurve,
    onDone?: () => void,
  ): void {
    this.clearFade(track);
    const rampVolume = Math.max(MIN_RAMP_TARGET, volume);
    track.volume = rampVolume;
    track.fadeGain = level / rampVolume;
    this.rampFade(track, gain, durationMs, curve, () => {
      // Unless the fader was moved meanwhile, which then is the level to keep.
      if (track.volume === rampVolume) track.volume = volume;
      this.applyTrackVolume(track);
      onDone?.();
    });
  }

  /**
   * Moves the whole desk to a saved mix in one go. A track that plays both
   * before and after carries straight on, and every level starts from what is
   * heard right now — so a mix chosen while the last one is still fading in
   * turns from there instead of jumping. Tracks that leave are paused, not
   * rewound: coming back to a mix picks them up where they were.
   *
   * Bus faders move too, and are folded into the same ramps, or every track on
   * the bus would step. Master is left alone; that is the room's volume.
   */
  applyMix(
    mix: { groupVolumes: Record<string, number>; tracks: MixTrack[] },
    durationMs: number,
  ): void {
    const entries = mix.tracks.flatMap((entry) => {
      const track = this.tracks.get(entry.id);
      if (!track) return [];
      this.syncFade(track);
      const bus = this.groups.get(track.groupId)?.volume ?? 1;
      return [{ entry, track, heard: track.volume * track.fadeGain * bus }];
    });
    for (const [groupId, volume] of Object.entries(mix.groupVolumes)) {
      if (groupId === ONESHOT_GROUP_ID) continue;
      this.ensureGroup(groupId).volume = Math.min(1, Math.max(0, volume));
    }

    for (const { entry, track, heard } of entries) {
      const volume = Math.min(1, Math.max(0, entry.volume));
      const running = this.isRunning(track);
      // Asked to play but not sounding yet; it has no level to ramp from.
      const starting = this.isStarting(track);
      const active = entry.active ?? (running && !this.isFadingOut(track));
      const bus = this.groups.get(track.groupId)?.volume ?? 1;
      const level = heard / Math.max(MIN_RAMP_TARGET, bus);

      if (active && running && !starting) {
        if (track.fade === null && Math.abs(level - volume) < 0.001) {
          track.volume = volume;
          this.applyTrackVolume(track);
        } else {
          this.glideTo(track, level, volume, 1, durationMs, "linear");
        }
      } else if (active) {
        this.clearFade(track);
        track.volume = volume;
        if (durationMs > 0) {
          track.fadeGain = 0;
          track.light = 0;
          this.applyTrackVolume(track);
          this.startElement(track, () => this.rampFade(track, 1, durationMs, "linear"));
        } else this.startAtFullLevel(track);
      } else if (running) {
        // One that hasn't come in yet has nothing to fade out.
        this.glideTo(track, level, volume, 0, starting ? 0 : durationMs, "linear", () => {
          const id = this.idOf(track);
          if (id !== null) this.pause(id);
        });
      } else {
        track.volume = volume;
      }
    }
    this.notify();
  }

  /** Silence, now: every track back to its start and every pad off, loops included. */
  stopAll(): void {
    for (const id of [...this.tracks.keys()]) this.stop(id);
    for (const id of [...this.oneShots.keys()]) this.stopOneShot(id);
  }

  /**
   * Ramps a track's gain down to silence over `durationMs`, then stops it
   * (pass `stop: false` to leave the source running silently instead).
   */
  fadeOut(
    id: string,
    durationMs: number,
    options: { curve?: FadeCurve; then?: "stop" | "pause" | "none" } = {},
  ): void {
    const track = this.getTrack(id);
    if (!this.isRunning(track)) return;
    const curve = options.curve ?? "linear";
    const settle = options.then ?? "stop";

    // One that hasn't come in yet has nothing to fade out.
    this.rampFade(track, 0, this.isStarting(track) ? 0 : durationMs, curve, () => {
      // Asked for again: the track may have moved slots while it faded.
      const currentId = this.idOf(track);
      if (currentId === null) return;
      // "pause" keeps the playhead where the fade left it, so a later fade in
      // resumes rather than restarts — what a master play/pause toggle implies.
      if (settle === "stop") this.stop(currentId);
      else if (settle === "pause") this.pause(currentId);
    });
  }

  /**
   * Fades `fromId` out and `toId` in over the same duration. The incoming
   * track's ramp begins when it is audible rather than when it is asked for,
   * so a cold track slides in a little behind the outgoing one instead of
   * appearing mid-fade.
   */
  crossfade(
    fromId: string,
    toId: string,
    durationMs: number,
    options: { curve?: FadeCurve; targetVolume?: number } = {},
  ): void {
    if (fromId === toId) return;
    this.fadeOut(fromId, durationMs, { curve: options.curve });
    this.fadeIn(toId, durationMs, { curve: options.curve, targetVolume: options.targetVolume });
  }

  /**
   * The four faders below take `live` for a drag in progress: the sound follows
   * the finger, but nobody is told, so the desk isn't redrawn for every pixel.
   * The value the drag ends on is then set without it.
   */
  setVolume(id: string, volume: number, live = false): void {
    const track = this.getTrack(id);
    track.volume = Math.min(1, Math.max(0, volume));
    // A fade goes on under the new level. One that was also bridging an older
    // level lets go of it, and is from here on as loud as it is lit.
    if (track.fade) {
      track.fade.gainFrom = track.fade.lightFrom;
      track.fade.gainTo = track.fade.lightTo;
    } else if (!track.cancelPendingFade) track.fadeGain = 1;
    this.applyTrackVolume(track);
    if (!live) this.notify();
  }

  setLoop(id: string, loop: boolean): void {
    const track = this.getTrack(id);
    track.element.loop = loop;
    this.notify();
  }

  /** Silences (or restores) a track without touching its volume/fade state. */
  setMuted(id: string, muted: boolean): void {
    const track = this.getTrack(id);
    track.muted = muted;
    this.applyTrackVolume(track);
    this.notify();
  }

  /** Scene-wide volume multiplier applied on top of every track's own level. */
  setMasterVolume(volume: number, live = false): void {
    const clamped = Math.min(1, Math.max(0, volume));
    this.masterVolume = clamped;
    // Decoded one-shots are still a Web Audio graph, so master lives in two places.
    if (this.masterGain && this.audioContext) {
      const now = this.audioContext.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(clamped, now);
    }
    for (const track of this.tracks.values()) this.applyTrackVolume(track);
    // ...and in a third for a streamed pad, which no more passes through the
    // master node than a music track does.
    for (const slot of this.oneShots.values()) this.applyOneShotVolume(slot);
    if (!live) this.notify();
  }

  /** Bus volume for a group of tracks (e.g. one mixer column). */
  setGroupVolume(groupId: string, volume: number, live = false): void {
    const clamped = Math.min(1, Math.max(0, volume));
    const group = this.ensureGroup(groupId);
    group.volume = clamped;
    if (group.gainNode && this.audioContext) {
      const now = this.audioContext.currentTime;
      group.gainNode.gain.cancelScheduledValues(now);
      group.gainNode.gain.setValueAtTime(clamped, now);
    }
    for (const track of this.tracks.values()) {
      if (track.groupId === groupId) this.applyTrackVolume(track);
    }
    if (groupId === ONESHOT_GROUP_ID) {
      for (const slot of this.oneShots.values()) this.applyOneShotVolume(slot);
    }
    if (!live) this.notify();
  }

  /** The `sourceKey` a track was loaded with, or null if there is no such track. */
  getTrackSource(id: string): string | null {
    return this.tracks.get(id)?.sourceKey ?? null;
  }

  /** True while any music track is audible or about to be. */
  isAnyTrackPlaying(): boolean {
    for (const track of this.tracks.values()) {
      if (this.isRunning(track)) return true;
    }
    return false;
  }

  /**
   * Drops every one-shot pad and everything still sounding from them, leaving
   * the music alone — what a scene keeps when it is left playing.
   */
  removeAllOneShots(): void {
    for (const id of [...this.oneShots.keys()]) this.removeOneShotSlot(id);
  }

  /**
   * Trades the tracks held under two ids; either may be empty, which makes it a
   * move. Nothing is reloaded, paused or restarted — a playing track plays
   * straight through — so only the bus it answers to can change how it sounds.
   */
  swapTracks(a: { id: string; groupId: string }, b: { id: string; groupId: string }): void {
    const trackA = this.tracks.get(a.id);
    const trackB = this.tracks.get(b.id);
    this.tracks.delete(a.id);
    this.tracks.delete(b.id);
    for (const [slot, track] of [
      [a, trackB],
      [b, trackA],
    ] as const) {
      if (!track) continue;
      this.ensureGroup(slot.groupId);
      track.groupId = slot.groupId;
      this.tracks.set(slot.id, track);
      this.applyTrackVolume(track);
    }
    this.notify();
  }

  removeTrack(id: string): void {
    const track = this.tracks.get(id);
    if (!track) return;
    this.clearFade(track);
    if (track.renewTimer !== null) clearInterval(track.renewTimer);
    if (track.stallTimer !== null) clearTimeout(track.stallTimer);
    releaseElement(track.element);
    track.levelGain?.disconnect();
    if (track.objectUrl) URL.revokeObjectURL(track.objectUrl);
    this.tracks.delete(id);
    this.releaseParkedIfAlone();
    this.notify();
  }

  /**
   * Fades everything currently playing down to silence over `durationMs` and
   * then tears the engine down. For the case the plain `dispose()` handles
   * badly: leaving a scene mid-session cuts every track off in the same frame,
   * which at the table sounds like the app crashed rather than like a scene
   * change.
   *
   * Detached from the caller on purpose — whoever navigates away is already
   * unmounting and can't await this. The elements and nodes being ramped are
   * held by this engine alone, so they stay alive until the ramp lands.
   */
  disposeWithFade(durationMs: number): void {
    const playing = [...this.tracks.values()].filter((track) => this.isRunning(track));
    if (playing.length === 0 || durationMs <= 0) {
      this.dispose();
      return;
    }

    // Listeners go first: the React tree that owned them is on its way out, and
    // notifying it from a timer after unmount is a state update to nothing.
    this.listeners.clear();
    for (const track of playing) {
      this.rampFade(track, 0, durationMs, "linear");
    }
    // One timer for the lot rather than a callback per track, so disposal
    // happens exactly once no matter how many ramps are in flight.
    this.pendingDisposeTimer = setTimeout(() => {
      this.pendingDisposeTimer = null;
      this.dispose();
    }, durationMs);
  }

  /**
   * Tears the engine down — unless music in another engine is playing and this
   * one still has elements running. Pausing those, and closing this engine's
   * context, would cut the other music out on iOS over Bluetooth (see halt()):
   * the dropout when a new scene's music started and the last scene's faded
   * away under it. So the engine retires instead, every track parked at
   * silence, and is torn down for real once nothing anywhere is left running
   * (see releaseParkedIfAlone).
   */
  dispose(): void {
    if (this.pendingDisposeTimer !== null) {
      clearTimeout(this.pendingDisposeTimer);
      this.pendingDisposeTimer = null;
    }
    if (!this.retiring && this.shouldRetire()) {
      this.retire();
      return;
    }
    this.retiring = false;
    engines.delete(this);
    for (const id of [...this.tracks.keys()]) this.removeTrack(id);
    for (const id of [...this.oneShots.keys()]) this.removeOneShotSlot(id);
    for (const group of this.groups.values()) group.gainNode?.disconnect();
    this.groups.clear();
    this.listeners.clear();
    // The context is shared and outlives this engine; only its own bus goes.
    this.masterGain?.disconnect();
    this.audioContext = null;
    this.masterGain = null;
  }

  private shouldRetire(): boolean {
    const elementsRunning = [...this.tracks.values()].some(
      (track) => track.levelGain !== null && !track.element.paused,
    );
    if (!elementsRunning) return false;
    return [...engines].some((engine) => engine !== this && engine.hasRunningTrack());
  }

  private retire(): void {
    debugLog("engine retiring under other music");
    this.retiring = true;
    // Nothing is listening any more; the scene that owned this engine is gone.
    this.listeners.clear();
    for (const track of this.tracks.values()) {
      this.clearFade(track);
      if (track.parkedAt === null && !track.element.paused) {
        track.parkedAt = track.element.currentTime;
        this.applyTrackVolume(track);
      }
    }
  }
}
