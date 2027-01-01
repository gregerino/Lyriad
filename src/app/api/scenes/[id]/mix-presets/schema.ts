import { z } from "zod";

const volume = z.number().min(0).max(1);

export const mixPresetSchema = z.object({
  name: z.string().trim().min(1).max(100),
  masterVolume: volume,
  groupVolumes: z.record(z.string(), volume),
  slotVolumes: z.record(z.string(), volume),
  activeTracks: z.record(z.string(), z.string().uuid()).nullable().default(null),
  position: z.number().int().min(1).max(5).nullable().default(null),
});

/** Spelled out rather than `.partial()`, whose defaults would null what a patch left out. */
export const mixPresetPatchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  masterVolume: volume.optional(),
  groupVolumes: z.record(z.string(), volume).optional(),
  slotVolumes: z.record(z.string(), volume).optional(),
  activeTracks: z.record(z.string(), z.string().uuid()).nullable().optional(),
  position: z.number().int().min(1).max(5).nullable().optional(),
});
