/** Shared between client and server — no node-only APIs here. */
import type { AudioCategory } from "@/types/domain";

export const MAX_AUDIO_UPLOAD_BYTES = 200 * 1024 * 1024;

/**
 * How long a signed playback URL stays valid. Music streams, fetching as it
 * goes, so a URL that runs out under a playing track cuts it off, and on iOS
 * leaves it silent for good. A running track can't be given a new one without
 * a gap in the sound, and a looping one may never pause — so this has to
 * outlast a whole session, not just a track. R2 allows up to seven days.
 */
export const PLAYBACK_URL_TTL_SECONDS = 12 * 60 * 60;

export const AUDIO_CATEGORIES = ["music", "oneshot"] as const;

export const AUDIO_CATEGORY_LABELS: Record<AudioCategory, string> = {
  music: "Musik",
  oneshot: "One-shot",
};

export const ALLOWED_AUDIO_EXTENSIONS = ["mp3", "m4a", "wav", "ogg"] as const;
export type AllowedAudioExtension = (typeof ALLOWED_AUDIO_EXTENSIONS)[number];

const EXTENSION_MIME_TYPES: Record<AllowedAudioExtension, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
};

/**
 * For a file input's `accept`. Both forms are listed because pickers differ in
 * which they honour; audio/x-m4a is what Apple's systems call an .m4a.
 */
export const AUDIO_FILE_ACCEPT = [
  ...Object.values(EXTENSION_MIME_TYPES),
  "audio/x-m4a",
  ...ALLOWED_AUDIO_EXTENSIONS.map((ext) => `.${ext}`),
].join(",");

/** The accepted formats as running text: "mp3, m4a, wav eller ogg". */
export const AUDIO_FORMATS_LABEL = `${ALLOWED_AUDIO_EXTENSIONS.slice(0, -1).join(", ")} eller ${ALLOWED_AUDIO_EXTENSIONS.at(-1)}`;

export function getFileExtension(filename: string): string | null {
  const match = /\.([a-zA-Z0-9]+)$/.exec(filename);
  return match ? match[1]!.toLowerCase() : null;
}

function isAllowedExtension(ext: string | null): ext is AllowedAudioExtension {
  return !!ext && (ALLOWED_AUDIO_EXTENSIONS as readonly string[]).includes(ext);
}

/** The MIME type we trust and store — derived from the extension, not the browser-reported type. */
export function getCanonicalMimeType(filename: string): string | null {
  const ext = getFileExtension(filename);
  return isAllowedExtension(ext) ? EXTENSION_MIME_TYPES[ext] : null;
}

export function isAllowedAudioFilename(filename: string): boolean {
  return isAllowedExtension(getFileExtension(filename));
}

/**
 * A filename as a slot label: the extension carries nothing at a glance, and
 * ".mp3" repeated across ten cards is ten times the same word.
 */
export function stripExtension(filename: string): string {
  return filename.replace(/\.[^./]+$/, "");
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}
