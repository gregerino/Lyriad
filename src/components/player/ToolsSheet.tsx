"use client";

import { useState, type MouseEvent } from "react";
import type { FadeCurve } from "@/audio-engine";
import { AudioUploader } from "@/components/audio/AudioUploader";
import { RenameMenuItem } from "@/components/ui/RenameMenuItem";
import type { AudioFileWithMeta, Campaign, MixPreset } from "@/types/domain";
import { Sheet } from "./Sheet";
import { DangerRow, LinkRow, Row } from "./sheets";

type CrossfadeOption = { slotIndex: number; label: string };

type ToolsSheetProps = {
  sceneId: string;
  sceneName: string;
  sceneDescription: string | null;
  oneShotSetId: string | undefined;
  /** In a draft an upload only goes to the library: placing it is a draft change. */
  preparing: boolean;
  onUploaded: (file: AudioFileWithMeta) => void;
  onAssigned: () => void;

  presets: MixPreset[];
  freePosition: number | null;
  onApplyPreset: (preset: MixPreset) => void;
  onPlacePreset: (preset: MixPreset, position: number) => void;
  onDeletePreset: (presetId: string) => void;

  crossfadeOptions: CrossfadeOption[];
  onCrossfade: (from: number, to: number, durationMs: number, curve: FadeCurve) => void;

  onRenameScene: (name: string) => void;
  campaigns: Campaign[];
  sceneCampaignId: string | null;
  onSceneCampaignChange: (campaignId: string | null) => void;
  onResetAudio: () => void;
  onDeleteScene: () => void;
  deletingScene: boolean;
  onLeave: (event: MouseEvent) => void;
  onClose: () => void;
};

/** Everything that shapes the desk but isn't touched while playing, and how it all works. */
export function ToolsSheet(props: ToolsSheetProps) {
  const { presets, preparing, freePosition, onClose } = props;
  const [uploading, setUploading] = useState(false);

  return (
    <Sheet title="Hjälp och verktyg" onClose={onClose} width={480}>
      <section className="flex flex-col gap-2">
        <p>
          Tryck på ett spårs namn eller tid för att spola, loopa, flytta eller byta namn. I
          Förbered ändrar du snabbmixar, favoriter och spårens ordning, och sparar allt på en gång.
        </p>
        <p>
          Tangentbord: <kbd>mellanslag</kbd> pausar och fortsätter, <kbd>1</kbd>–<kbd>5</kbd> väljer
          snabbmix, <kbd>?</kbd> öppnar den här rutan.
        </p>
      </section>

      <h3>Ljud</h3>
      <LinkRow href="/library" label="Ljudbibliotek" onClick={props.onLeave} />
      <Row
        icon="Plus"
        label="Ladda upp ljud"
        pressed={uploading}
        onClick={() => setUploading(!uploading)}
      />
      {uploading && (
        <AudioUploader
          sceneId={preparing ? undefined : props.sceneId}
          oneShotSetId={preparing ? undefined : props.oneShotSetId}
          onUploaded={props.onUploaded}
          onAssigned={props.onAssigned}
        />
      )}
      <Row icon="RotateCw" label="Återställ ljud" note="tystar allt" onClick={props.onResetAudio} />

      {presets.length > 0 && <h3>Snabbmixar</h3>}
      {presets.map((preset) => (
        <div key={preset.id} className="ly-mix-row">
          <Row
            label={preset.name}
            note={preset.position ? `plats ${preset.position}` : "utan plats"}
            onClick={() => props.onApplyPreset(preset)}
          />
          {preset.position === null && freePosition !== null && (
            <Row
              label={`Till plats ${freePosition}`}
              disabled={preparing}
              onClick={() => props.onPlacePreset(preset, freePosition)}
            />
          )}
          <DangerRow
            label="Ta bort"
            disabled={preparing}
            onConfirm={() => props.onDeletePreset(preset.id)}
          />
        </div>
      ))}

      {props.crossfadeOptions.length >= 2 && (
        <Crossfade options={props.crossfadeOptions} onCrossfade={props.onCrossfade} />
      )}

      <h3>Scenen</h3>
      {props.sceneDescription && <p>{props.sceneDescription}</p>}
      <LinkRow href="/scenes" label="Alla scener" onClick={props.onLeave} />
      <RenameMenuItem
        value={props.sceneName}
        // A scene always has a name, so null — cleared or unchanged — leaves it.
        fallback={props.sceneName}
        onCommit={(name) => {
          if (name) props.onRenameScene(name);
        }}
        onDone={onClose}
        itemClassName="ly-row"
        label="Byt namn på scenen"
      />
      {props.campaigns.length > 0 && (
        <label className="ly-field">
          Kampanj
          <select
            value={props.sceneCampaignId ?? ""}
            onChange={(e) => props.onSceneCampaignChange(e.target.value || null)}
          >
            <option value="">Utan kampanj</option>
            {props.campaigns.map((campaign) => (
              <option key={campaign.id} value={campaign.id}>
                {campaign.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <DangerRow
        label={props.deletingScene ? "Tar bort…" : "Ta bort scen"}
        disabled={props.deletingScene || preparing}
        onConfirm={props.onDeleteScene}
      />
    </Sheet>
  );
}

function Crossfade({
  options,
  onCrossfade,
}: {
  options: CrossfadeOption[];
  onCrossfade: ToolsSheetProps["onCrossfade"];
}) {
  const [from, setFrom] = useState(options[0]!.slotIndex);
  const [to, setTo] = useState(options[1]!.slotIndex);
  const [ms, setMs] = useState(3000);
  const [curve, setCurve] = useState<FadeCurve>("linear");

  const pick = (label: string, value: number, onChange: (slotIndex: number) => void) => (
    <label className="ly-field">
      {label}
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {options.map((option) => (
          <option key={option.slotIndex} value={option.slotIndex}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <>
      <h3>Crossfade</h3>
      <div className="ly-row-group">
        {pick("Från", from, setFrom)}
        {pick("Till", to, setTo)}
      </div>
      <div className="ly-row-group">
        <label className="ly-field">
          Tid (ms)
          <input
            type="number"
            min={0}
            step={100}
            value={ms}
            onChange={(e) => setMs(Number(e.target.value))}
          />
        </label>
        <label className="ly-field">
          Kurva
          <select value={curve} onChange={(e) => setCurve(e.target.value as FadeCurve)}>
            <option value="linear">Linjär</option>
            <option value="exponential">Exponentiell</option>
          </select>
        </label>
      </div>
      <Row
        label="Starta crossfade"
        disabled={from === to}
        onClick={() => onCrossfade(from, to, ms, curve)}
      />
    </>
  );
}
