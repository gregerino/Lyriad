"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AudioUploader } from "@/components/audio/AudioUploader";
import { AudioFilePicker } from "@/components/slots/AudioFilePicker";
import { RenameMenuItem } from "@/components/ui/RenameMenuItem";
import { Slider } from "@/components/ui/Slider";
import { stripExtension } from "@/lib/audio/limits";
import type {
  AudioCategory,
  AudioFileWithMeta,
  Campaign,
  Collection,
  MixPreset,
  OneShotFavorite,
  OneShotSet,
  OneShotSlot,
} from "@/types/domain";
import { Fader } from "./Fader";
import { Glyph, SceneSymbol, type GlyphName } from "./Icon";
import { Sheet } from "./Sheet";
import { formatClock, formatLength, onTick } from "./clock";
import { isSymbolName, SYMBOLS, symbolFor, type SymbolName } from "./symbols";
import type { NavScene } from "./usePlayerNav";

type RowProps = {
  icon?: GlyphName;
  label: string;
  note?: string;
  tone?: "danger" | "primary";
  current?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
};

export function Row({ icon, label, note, tone, current, pressed, disabled, onClick }: RowProps) {
  return (
    <button
      type="button"
      className="ly-row"
      data-tone={tone}
      aria-current={current ? "true" : undefined}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {icon && <Glyph name={icon} size={18} />}
      <span>{label}</span>
      {note && <small>{note}</small>}
      {current && <Glyph name="Check" size={18} />}
    </button>
  );
}

/** Something that can't be undone asks once more, in the same place. */
export function DangerRow({
  label,
  disabled,
  onConfirm,
}: {
  label: string;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <Row
      icon="X"
      tone="danger"
      disabled={disabled}
      label={asking ? "Säker? Tryck igen" : label}
      onClick={() => (asking ? onConfirm() : setAsking(true))}
    />
  );
}

/* ---- fade ---- */

export function FadeSheet({
  options,
  value,
  onChange,
  onClose,
}: {
  options: (number | null)[];
  value: number | null;
  onChange: (ms: number | null) => void;
  onClose: () => void;
}) {
  return (
    <Sheet title="Toning" onClose={onClose} width={360}>
      <p>Gäller när musik startar och pausas, och när du byter snabbmix.</p>
      {options.map((ms) => (
        <Row
          key={ms ?? 0}
          label={`${(ms ?? 0) / 1000} sekunder`}
          note={ms === null ? "växlar direkt" : undefined}
          current={ms === value}
          onClick={() => {
            onChange(ms);
            onClose();
          }}
        />
      ))}
    </Sheet>
  );
}

/* ---- campaign and scene ---- */

type SceneChoicesProps = {
  campaigns: Campaign[];
  activeCampaignId: string | null;
  onSelectCampaign: (campaignId: string | null) => void;
  scenesTitle: string;
  /** Said where the scenes would have been. Without it the heading goes too. */
  emptyText?: string;
  scenes: NavScene[];
  sceneId: string;
  onOpenScene: (path: string) => void;
  onClose: () => void;
};

/** The campaigns and the chosen one's scenes: in the header's menu, and in the phone's sheet. */
export function SceneChoices({
  campaigns,
  activeCampaignId,
  onSelectCampaign,
  scenesTitle,
  emptyText,
  scenes,
  sceneId,
  onOpenScene,
  onClose,
}: SceneChoicesProps) {
  const shown =
    activeCampaignId === null ? scenes : scenes.filter((s) => s.campaignId === activeCampaignId);

  return (
    <>
      {campaigns.length > 0 && (
        <>
          <h3>Kampanj</h3>
          <Row
            label="Alla kampanjer"
            current={activeCampaignId === null}
            onClick={() => onSelectCampaign(null)}
          />
          {campaigns.map((campaign) => (
            <Row
              key={campaign.id}
              label={campaign.name}
              current={campaign.id === activeCampaignId}
              onClick={() => onSelectCampaign(campaign.id)}
            />
          ))}
        </>
      )}
      {(shown.length > 0 || emptyText) && <h3>{scenesTitle}</h3>}
      {shown.length === 0 && emptyText && <p>{emptyText}</p>}
      {shown.map((scene) => (
        <Row
          key={scene.id}
          label={scene.name}
          note={scene.favorite ? "favorit" : undefined}
          current={scene.id === sceneId}
          onClick={() => (scene.id === sceneId ? onClose() : onOpenScene(`/scenes/${scene.id}`))}
        />
      ))}
      <Row
        icon="ChevronRight"
        label="Hantera scener och kampanjer"
        onClick={() => onOpenScene("/scenes")}
      />
    </>
  );
}

export function ScenesSheet(props: SceneChoicesProps) {
  return (
    <Sheet title="Kampanj och scener" onClose={props.onClose}>
      <SceneChoices {...props} />
    </Sheet>
  );
}

/* ---- picking a sound ---- */

/** The library and an upload, side by side: both end in one chosen file. */
export function SoundPicker({
  category,
  files,
  collections,
  busy,
  onUploaded,
  onPick,
}: {
  category: AudioCategory;
  files: AudioFileWithMeta[];
  collections: Collection[];
  busy: boolean;
  onUploaded: (file: AudioFileWithMeta) => void;
  onPick: (audioFileId: string) => void;
}) {
  return (
    <>
      <h3>Från biblioteket</h3>
      <AudioFilePicker
        files={files}
        collections={collections}
        preferredCategory={category}
        disabled={busy}
        onSelect={onPick}
      />
      <h3>Importera ljud</h3>
      <AudioUploader
        category={category}
        onUploaded={(file) => {
          // Into the library first, or the slot would hold an id nothing can name.
          onUploaded(file);
          onPick(file.id);
        }}
      />
    </>
  );
}

/* ---- one music track ---- */

export type TrackSheetProps = {
  trackId: string;
  name: string;
  fallbackName: string;
  ready: boolean;
  playing: boolean;
  duration: number;
  loop: boolean;
  muted: boolean;
  getPosition: (trackId: string) => number;
  onSeek: (seconds: number) => void;
  onPlayFromStart: () => void;
  onStop: () => void;
  onRename: (name: string | null) => void;
  onLoop: (loop: boolean) => void;
  onMute: (muted: boolean) => void;
  /** Null where there is nowhere to go. */
  moves: { label: string; run: (() => void) | null }[];
  onClear: () => void;
  onClose: () => void;
};

export function TrackSheet(props: TrackSheetProps) {
  const { trackId, getPosition, duration, onClose } = props;
  return (
    <Sheet title={props.name} onClose={onClose}>
      {props.ready && (
        <SeekField
          trackId={trackId}
          duration={duration}
          getPosition={getPosition}
          onSeek={props.onSeek}
        />
      )}
      <div className="ly-row-group">
        <Row
          icon="Play"
          label="Från början"
          disabled={!props.ready}
          onClick={props.onPlayFromStart}
        />
        <Row icon="Square" label="Stopp" disabled={!props.ready} onClick={props.onStop} />
      </div>
      <div className="ly-row-group">
        <Row
          icon="Repeat"
          label={props.loop ? "Loop på" : "Loop av"}
          pressed={props.loop}
          onClick={() => props.onLoop(!props.loop)}
        />
        <Row
          icon={props.muted ? "VolumeX" : "Volume2"}
          label={props.muted ? "Ljudet av" : "Ljudet på"}
          pressed={props.muted}
          disabled={!props.ready}
          onClick={() => props.onMute(!props.muted)}
        />
      </div>
      <h3>Flytta</h3>
      <div className="ly-row-group">
        {props.moves.map((move) => (
          <Row
            key={move.label}
            label={move.label}
            disabled={move.run === null}
            onClick={() => move.run?.()}
          />
        ))}
      </div>
      <h3>Plats</h3>
      <RenameMenuItem
        value={props.name}
        fallback={props.fallbackName}
        onCommit={props.onRename}
        onDone={onClose}
        itemClassName="ly-row"
      />
      <Row icon="X" tone="danger" label="Rensa plats" onClick={props.onClear} />
    </Sheet>
  );
}

function SeekField({
  trackId,
  duration,
  getPosition,
  onSeek,
}: {
  trackId: string;
  duration: number;
  getPosition: (trackId: string) => number;
  onSeek: (seconds: number) => void;
}) {
  const [position, setPosition] = useState(() => getPosition(trackId));
  /** Held while dragging, so the running time can't move the knob. */
  const [scrub, setScrub] = useState<number | null>(null);
  useEffect(() => onTick(() => setPosition(Math.floor(getPosition(trackId)))), [
    trackId,
    getPosition,
  ]);

  const shown = Math.min(scrub ?? position, duration);
  return (
    <div className="ly-field">
      <output aria-live="off">
        {formatClock(shown)} / {formatLength(duration)}
      </output>
      <Slider
        value={Math.floor(shown)}
        min={0}
        max={Math.max(1, Math.floor(duration))}
        step={1}
        disabled={duration <= 0}
        onChange={setScrub}
        onCommit={(seconds) => {
          if (scrub !== null) onSeek(seconds);
          setScrub(null);
          setPosition(getPosition(trackId));
        }}
        aria-label="Spola i spåret"
        aria-valuetext={`${formatClock(shown)} av ${formatLength(duration)}`}
      />
      <div className="ly-row-group">
        {[-600, -30, 30, 600].map((step) => (
          <button
            key={step}
            type="button"
            className="ly-row"
            disabled={duration <= 0}
            aria-label={`${step < 0 ? "Bakåt" : "Framåt"} ${
              Math.abs(step) === 600 ? "10 minuter" : "30 sekunder"
            }`}
            onClick={() => {
              // Short of the very end, which would finish the track instead.
              const to = Math.min(Math.max(0, getPosition(trackId) + step), duration - 1);
              onSeek(to);
              setPosition(Math.floor(to));
            }}
          >
            <span>
              {step < 0 ? "−" : "+"}
              {Math.abs(step) === 600 ? "10 min" : "30 s"}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---- quick mix ---- */

export type MixTrack = { slotIndex: number; fileId: string; name: string; volume: number };
/** What goes in a mix: tracks on the desk, and files that are yet to get a slot there. */
export type MixChoice = {
  slots: number[];
  files: string[];
  /** Every track's level in the mix, by slot. */
  levels: Record<string, number>;
  /** The levels are the desk's own, the buses' included. */
  fromDesk: boolean;
};

/** Names a mix and picks its tracks: a new one for an empty key, or one there already. */
export function MixSheet({
  title,
  preset,
  takenPositions,
  onMove,
  onDelete,
  buses,
  initialSlots,
  freeSlots,
  files,
  collections,
  onUploaded,
  onSave,
  onClose,
}: {
  title: string;
  /** The mix being edited; absent for a new one. */
  preset?: MixPreset;
  takenPositions: number[];
  onMove?: (position: number) => void;
  onDelete?: () => void;
  buses: { title: string; tracks: MixTrack[] }[];
  /** Ticked from the start: what is playing, or what the mix has. */
  initialSlots: number[];
  freeSlots: number;
  files: AudioFileWithMeta[];
  collections: Collection[];
  onUploaded: (file: AudioFileWithMeta) => void;
  /** Resolves to an error message, or null when it was saved. */
  onSave: (name: string, choice: MixChoice) => Promise<string | null>;
  onClose: () => void;
}) {
  const [name, setName] = useState(preset?.name ?? "");
  const [slots, setSlots] = useState(initialSlots);
  const [fromDesk, setFromDesk] = useState(!preset);
  const [added, setAdded] = useState<string[]>([]);
  const [browsing, setBrowsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onDesk = buses.flatMap((bus) => bus.tracks);
  const room = freeSlots - added.length;
  const count = slots.length + added.length;

  /** As saved, unless the track is new to the mix or the desk's levels were asked for. */
  function levelOf({ slotIndex, fileId, volume }: MixTrack): number {
    if (fromDesk || !preset) return volume;
    const before = preset.activeTracks?.[slotIndex];
    const isNew = slots.includes(slotIndex) && !initialSlots.includes(slotIndex);
    const replaced = before !== undefined && before !== fileId;
    return isNew || replaced ? volume : (preset.slotVolumes[slotIndex] ?? volume);
  }

  function toggle(slotIndex: number) {
    setSlots((prev) =>
      prev.includes(slotIndex) ? prev.filter((i) => i !== slotIndex) : [...prev, slotIndex]
    );
  }

  function pick(fileId: string) {
    setBrowsing(false);
    // A sound that is on the desk already needs no second slot.
    const track = onDesk.find((t) => t.fileId === fileId);
    if (track) setSlots((prev) => [...new Set([...prev, track.slotIndex])]);
    else setAdded((prev) => [...new Set([...prev, fileId])]);
  }

  async function submit() {
    if (!name.trim() || saving) return;
    setSaving(true);
    const message = await onSave(name.trim(), {
      slots,
      files: added,
      levels: Object.fromEntries(onDesk.map((track) => [track.slotIndex, levelOf(track)])),
      fromDesk,
    });
    if (message === null) return onClose();
    setSaving(false);
    setError(message);
  }

  return (
    <Sheet title={title} onClose={onClose} width={620}>
      <label className="ly-field">
        Namn
        <input
          type="text"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
          }}
        />
      </label>
      <p>
        Välj vilka spår som ska spela i mixen.
        {!preset && " Nivåerna tas från mixern som den står nu."}
        {preset?.activeTracks === null &&
          " Den här äldre mixen ändrar bara nivåer, tills du väljer spår till den."}
      </p>
      <div className="ly-mix-tracks">
        {buses.map(
          (bus) =>
            bus.tracks.length > 0 && (
              <section key={bus.title}>
                <h3>{bus.title}</h3>
                {bus.tracks.map((track) => (
                  <PickRow
                    key={track.slotIndex}
                    label={track.name}
                    note={`${Math.round(levelOf(track) * 100)} %`}
                    picked={slots.includes(track.slotIndex)}
                    onClick={() => toggle(track.slotIndex)}
                  />
                ))}
              </section>
            )
        )}
      </div>
      {added.length > 0 && (
        <>
          <h3>Nya från biblioteket</h3>
          {added.map((fileId) => (
            <PickRow
              key={fileId}
              label={stripExtension(files.find((f) => f.id === fileId)?.filename ?? "Okänd fil")}
              note="läggs i mixern"
              picked
              onClick={() => setAdded((prev) => prev.filter((id) => id !== fileId))}
            />
          ))}
        </>
      )}
      {browsing ? (
        <SoundPicker
          category="music"
          files={files}
          collections={collections}
          busy={saving}
          onUploaded={onUploaded}
          onPick={pick}
        />
      ) : (
        <Row
          icon="Plus"
          label="Lägg till från biblioteket"
          note={room > 0 ? undefined : "mixern är full"}
          disabled={room <= 0 || saving}
          onClick={() => setBrowsing(true)}
        />
      )}
      {preset && (
        <>
          <PickRow
            label="Ta nivåerna från mixern som den står nu"
            picked={fromDesk}
            onClick={() => setFromDesk(!fromDesk)}
          />
          <h3>Plats</h3>
          <div className="ly-row-group">
            {[1, 2, 3, 4, 5].map((position) => (
              <button
                key={position}
                type="button"
                className="ly-row"
                aria-label={`Plats ${position}`}
                aria-pressed={preset.position === position}
                // Without a key of its own it has nothing to trade with.
                disabled={preset.position === null && takenPositions.includes(position)}
                onClick={() => {
                  if (position !== preset.position) onMove?.(position);
                }}
              >
                <span>{position}</span>
              </button>
            ))}
          </div>
          {onDelete && <DangerRow label="Ta bort mixen" disabled={saving} onConfirm={onDelete} />}
        </>
      )}
      <div className="ly-sheet-foot">
        {error && <p role="alert">{error}</p>}
        <Row
          icon="Save"
          tone="primary"
          label={saving ? "Sparar…" : count > 0 ? `Spara mix med ${count} spår` : "Spara mix"}
          disabled={!name.trim() || saving}
          onClick={() => void submit()}
        />
      </div>
    </Sheet>
  );
}

/** A row that is in or out, and keeps its place either way. */
function PickRow({
  label,
  note,
  picked,
  onClick,
}: {
  label: string;
  note?: string;
  picked: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={picked}
      className="ly-row ly-pick"
      onClick={onClick}
    >
      <i aria-hidden="true">{picked && <Glyph name="Check" size={16} />}</i>
      <span>{label}</span>
      {note && <small>{note}</small>}
    </button>
  );
}

export type DraftMix = { position: number; name: string; presetId: string | null };

/** In Förbered: which key the draft is saved to, and what it says on it. */
export function DraftMixSheet({
  keys,
  mix,
  onChoose,
  onRename,
  onClose,
}: {
  keys: { position: number; name: string | null }[];
  mix: DraftMix | null;
  onChoose: (position: number) => void;
  onRename: (name: string) => void;
  onClose: () => void;
}) {
  return (
    <Sheet title="Snabbmix" onClose={onClose}>
      <p>Spara lägger spåren och nivåerna du ser nu på den valda tangenten.</p>
      {keys.map((key) => (
        <Row
          key={key.position}
          label={key.name ?? "Tom plats"}
          note={`plats ${key.position}`}
          current={mix?.position === key.position}
          onClick={() => onChoose(key.position)}
        />
      ))}
      {mix && (
        <label className="ly-field">
          Namn
          <input
            type="text"
            value={mix.name}
            maxLength={100}
            onChange={(e) => onRename(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onClose();
            }}
          />
        </label>
      )}
      <Row icon="Check" tone="primary" label="Klar" onClick={onClose} />
    </Sheet>
  );
}

/* ---- one-shot sets ---- */

const padName = (slot: OneShotSlot, files: Map<string, AudioFileWithMeta>) => {
  const file = slot.audioFileId ? files.get(slot.audioFileId) : undefined;
  return slot.name ?? (file ? stripExtension(file.filename) : "Okänd fil");
};

const countFilled = (set: OneShotSet) => set.slots.filter((slot) => slot.audioFileId).length;

/** The sets to choose from, in the menu on the dock. */
export function SetChoices({
  sets,
  activeSetId,
  creating,
  onSelect,
  onEdit,
  onCreate,
  onClose,
}: {
  sets: OneShotSet[];
  activeSetId: string | null;
  creating: boolean;
  onSelect: (setId: string) => void;
  onEdit: () => void;
  onCreate: () => void;
  onClose: () => void;
}) {
  const groups = [...new Set(sets.map((set) => set.groupName))];
  const active = sets.find((set) => set.id === activeSetId);
  return (
    <>
      {sets.length === 0 && <p>Inga ljudset än. Ett set har tjugo platser och kan visas i alla scener.</p>}
      {groups.map((group) => (
        <section key={group ?? ""} className="flex flex-col gap-2">
          <h3>{group ?? (groups.length > 1 ? "Utan grupp" : "Ljudset")}</h3>
          {sets
            .filter((set) => set.groupName === group)
            .map((set) => (
              <Row
                key={set.id}
                label={set.name}
                note={`${countFilled(set)} ljud`}
                current={set.id === activeSetId}
                onClick={() => {
                  onSelect(set.id);
                  onClose();
                }}
              />
            ))}
        </section>
      ))}
      <h3>Ändra</h3>
      {active && (
        <Row
          icon="PencilLine"
          label={`Redigera ${active.name}`}
          onClick={() => {
            onClose();
            onEdit();
          }}
        />
      )}
      <Row
        icon="Plus"
        label="Nytt ljudset"
        disabled={creating}
        onClick={() => {
          onClose();
          onCreate();
        }}
      />
    </>
  );
}

export function SetEditorSheet({
  set,
  files,
  onOpenPad,
  onRename,
  onGroup,
  onDelete,
  onClose,
}: {
  set: OneShotSet;
  files: Map<string, AudioFileWithMeta>;
  onOpenPad: (slotIndex: number) => void;
  onRename: (name: string) => void;
  onGroup: (groupName: string | null) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={set.name} onClose={onClose} width={620}>
      <p>Set delas mellan alla scener, och ändringar här sparas direkt.</p>
      <div className="ly-pad-list">
        {set.slots.map((slot) => (
          <Row
            key={slot.slotIndex}
            icon={slot.audioFileId ? undefined : "Plus"}
            label={slot.audioFileId ? padName(slot, files) : "Tom plats"}
            note={slot.loop && slot.audioFileId ? "loop" : String(slot.slotIndex)}
            onClick={() => onOpenPad(slot.slotIndex)}
          />
        ))}
      </div>
      <h3>Setet</h3>
      <RenameMenuItem
        value={set.name}
        fallback={set.name}
        // No file name to fall back on, so an emptied field leaves it alone.
        onCommit={(name) => {
          if (name) onRename(name);
        }}
        onDone={onClose}
        itemClassName="ly-row"
        label="Byt namn på setet"
      />
      <RenameMenuItem
        value={set.groupName ?? ""}
        fallback=""
        onCommit={onGroup}
        onDone={onClose}
        itemClassName="ly-row"
        label={set.groupName ? `Grupp: ${set.groupName}` : "Lägg i en grupp"}
      />
      <Row icon="X" tone="danger" label="Radera setet" onClick={onDelete} />
    </Sheet>
  );
}

export function PadSheet({
  slot,
  files,
  libraryFiles,
  collections,
  volume,
  busy,
  error,
  ready,
  onAssign,
  onUploaded,
  onPreview,
  onVolumeLive,
  onVolume,
  onLoop,
  onRename,
  onIcon,
  onClear,
  onClose,
}: {
  slot: OneShotSlot;
  files: Map<string, AudioFileWithMeta>;
  libraryFiles: AudioFileWithMeta[];
  collections: Collection[];
  volume: number;
  busy: boolean;
  error: string | null;
  ready: boolean;
  onAssign: (audioFileId: string) => void;
  onUploaded: (file: AudioFileWithMeta) => void;
  onPreview: () => void;
  onVolumeLive: (volume: number) => void;
  onVolume: (volume: number) => void;
  onLoop: (loop: boolean) => void;
  onRename: (name: string | null) => void;
  onIcon: (icon: SymbolName | null) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  if (!slot.audioFileId) {
    return (
      <Sheet title={`Effekt på plats ${slot.slotIndex}`} onClose={onClose}>
        {error && <p role="alert">{error}</p>}
        <SoundPicker
          category="oneshot"
          files={libraryFiles}
          collections={collections}
          busy={busy}
          onUploaded={onUploaded}
          onPick={onAssign}
        />
      </Sheet>
    );
  }

  const name = padName(slot, files);
  const file = files.get(slot.audioFileId);
  const shown = isSymbolName(slot.icon) ? slot.icon : (symbolFor(name) ?? "magi");
  return (
    <Sheet title={name} onClose={onClose}>
      <div className="ly-row-group">
        <Row icon="Play" label="Lyssna" disabled={!ready} onClick={onPreview} />
        <Row
          icon="Repeat"
          label={slot.loop ? "Loop på" : "Loop av"}
          pressed={slot.loop}
          onClick={() => onLoop(!slot.loop)}
        />
      </div>
      <div className="flex items-center gap-3">
        <Glyph name="Volume2" size={18} className="ly-volume-icon" />
        <Fader
          value={volume}
          onLive={onVolumeLive}
          onCommit={onVolume}
          label={`Volym för ${name}`}
          showPercent
        />
      </div>
      <h3>Symbol</h3>
      <div className="ly-symbols">
        {(Object.keys(SYMBOLS) as SymbolName[]).map((symbol) => (
          <button
            key={symbol}
            type="button"
            className="ly-icon-button"
            aria-pressed={symbol === shown}
            aria-label={SYMBOLS[symbol].label}
            title={SYMBOLS[symbol].label}
            onClick={() => onIcon(symbol)}
          >
            <SceneSymbol name={symbol} size={26} />
          </button>
        ))}
      </div>
      <h3>Plats</h3>
      <RenameMenuItem
        value={name}
        fallback={file ? stripExtension(file.filename) : "Okänd fil"}
        onCommit={(next) => {
          if (next !== slot.name) onRename(next);
        }}
        onDone={onClose}
        itemClassName="ly-row"
      />
      <Row icon="X" tone="danger" label="Rensa plats" disabled={busy} onClick={onClear} />
    </Sheet>
  );
}

export function FavoriteSheet({
  position,
  sets,
  files,
  current,
  onPick,
  onClose,
}: {
  position: number;
  sets: OneShotSet[];
  files: Map<string, AudioFileWithMeta>;
  current: OneShotFavorite | null;
  onPick: (pad: { setId: string; slotIndex: number } | null) => void;
  onClose: () => void;
}) {
  const filled = sets.filter((set) => countFilled(set) > 0);
  const [setId, setSetId] = useState(current?.setId ?? filled[0]?.id ?? "");
  const set = filled.find((s) => s.id === setId);
  return (
    <Sheet title={`Favorit ${position}`} onClose={onClose}>
      <p>Favoriterna är dina egna och följer med till alla scener.</p>
      {filled.length === 0 ? (
        <p>Lägg först in effekter i ett ljudset.</p>
      ) : (
        <label className="ly-field">
          Ljudset
          <select value={setId} onChange={(e) => setSetId(e.target.value)}>
            {filled.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {set?.slots
        .filter((slot) => slot.audioFileId)
        .map((slot) => (
          <Row
            key={slot.slotIndex}
            label={padName(slot, files)}
            note={slot.loop ? "loop" : undefined}
            current={current?.setId === set.id && current.slotIndex === slot.slotIndex}
            onClick={() => onPick({ setId: set.id, slotIndex: slot.slotIndex })}
          />
        ))}
      {current && (
        <Row icon="X" tone="danger" label="Ta bort favoriten" onClick={() => onPick(null)} />
      )}
    </Sheet>
  );
}

export { padName };

/** Opens as a link, looks like a row. */
export function LinkRow({ href, label, onClick }: { href: string; label: string; onClick?: (e: React.MouseEvent) => void }) {
  return (
    <Link href={href} className="ly-row" onClick={onClick}>
      <Glyph name="ChevronRight" size={18} />
      <span>{label}</span>
    </Link>
  );
}
