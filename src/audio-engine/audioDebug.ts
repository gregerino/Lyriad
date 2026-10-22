// TEMPORARY: diagnostics for the dropout on iPad over Bluetooth, where the
// track still playing cuts out for ~2 s as another one's fade out lands. Only
// active with ?debug=audio in the address. Remove once the cause is found.
//
// The question it answers: does the signal stop inside the Web Audio graph
// (a track's level drops, the context stalls or changes state), or does the
// graph carry on while the route out to the speaker drops (outputLatency
// moves, nothing else does)?

const startedAt = Date.now();
const log: string[] = [];
const listeners = new Set<() => void>();
const taps = new Map<string, AnalyserNode>();
const audible = new Map<string, boolean>();
let watchedContext: AudioContext | null = null;

/** Below this RMS a track counts as silent: -60 dB, the element volume floor. */
const SILENT_RMS = 0.001;
const SAMPLE_MS = 100;

export function isAudioDebugEnabled(): boolean {
  return typeof window !== "undefined" && window.location.search.includes("debug=audio");
}

export function debugLog(message: string): void {
  if (!isAudioDebugEnabled()) return;
  log.push(`${((Date.now() - startedAt) / 1000).toFixed(2)}s ${message}`);
  if (log.length > 200) log.shift();
  for (const listener of listeners) listener();
}

export function getDebugLog(): string[] {
  return log;
}

export function subscribeDebugLog(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const ELEMENT_EVENTS = ["playing", "pause", "waiting", "stalled", "seeking", "seeked", "ended", "error"];

export function watchElement(id: string, element: HTMLAudioElement): void {
  if (!isAudioDebugEnabled()) return;
  for (const type of ELEMENT_EVENTS) {
    element.addEventListener(type, () =>
      debugLog(`${id} ${type} t=${element.currentTime.toFixed(2)}`),
    );
  }
}

/** Measures what a track's level node actually puts out, after every fader. */
export function tapLevel(id: string, ctx: AudioContext, node: AudioNode): void {
  if (!isAudioDebugEnabled()) return;
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  node.connect(analyser);
  // Pulled into rendering through a silent path; an analyser hanging off
  // nothing may never be processed.
  const sink = ctx.createGain();
  sink.gain.value = 0;
  analyser.connect(sink);
  sink.connect(ctx.destination);
  taps.set(id, analyser);
}

export function watchContext(ctx: AudioContext): void {
  if (!isAudioDebugEnabled() || watchedContext === ctx) return;
  watchedContext = ctx;
  debugLog(`ctx ${ctx.state} sr=${ctx.sampleRate} base=${ctx.baseLatency?.toFixed(3)}`);
  ctx.addEventListener("statechange", () => debugLog(`ctx state → ${ctx.state}`));

  let lastWall = performance.now();
  let lastCtx = ctx.currentTime;
  let lastLatency = ctx.outputLatency;
  const buffer = new Float32Array(2048);
  const timer = setInterval(() => {
    if (ctx.state === "closed") {
      clearInterval(timer);
      return;
    }
    const wall = performance.now();
    const wallDelta = (wall - lastWall) / 1000;
    const ctxDelta = ctx.currentTime - lastCtx;
    // Rendering fell behind the clock on the wall: the graph itself stopped.
    if (ctx.state === "running" && ctxDelta < wallDelta * 0.5) {
      debugLog(`ctx stall: ${ctxDelta.toFixed(3)}s rendered in ${wallDelta.toFixed(3)}s`);
    }
    lastWall = wall;
    lastCtx = ctx.currentTime;

    const latency = ctx.outputLatency;
    if (Math.abs((latency ?? 0) - (lastLatency ?? 0)) > 0.005) {
      debugLog(`outputLatency ${lastLatency?.toFixed(3)} → ${latency?.toFixed(3)}`);
      lastLatency = latency;
    }

    for (const [id, analyser] of taps) {
      analyser.getFloatTimeDomainData(buffer);
      let sum = 0;
      for (const sample of buffer) sum += sample * sample;
      const rms = Math.sqrt(sum / buffer.length);
      const isAudible = rms > SILENT_RMS;
      if (audible.get(id) !== isAudible) {
        audible.set(id, isAudible);
        debugLog(`${id} signal ${isAudible ? "on" : "off"} rms=${rms.toFixed(4)}`);
      }
    }
  }, SAMPLE_MS);
}
