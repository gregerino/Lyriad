import { NextResponse } from "next/server";
import { deleteMixPreset, updateMixPreset } from "@/lib/db/queries";
import { mixPresetPatchSchema } from "../schema";

type RouteParams = { params: Promise<{ id: string; presetId: string }> };

export async function PATCH(request: Request, { params }: RouteParams) {
  const { id: sceneId, presetId } = await params;
  const body = await request.json().catch(() => null);
  const parsed = mixPresetPatchSchema.safeParse(body);
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    return NextResponse.json(
      { error: "Invalid mix preset payload", issues: parsed.error?.issues },
      { status: 400 }
    );
  }
  const preset = await updateMixPreset(sceneId, presetId, parsed.data);
  if (!preset) {
    return NextResponse.json({ error: "Mix preset not found" }, { status: 404 });
  }
  return NextResponse.json({ preset });
}

export async function DELETE(_request: Request, { params }: RouteParams) {
  const { id: sceneId, presetId } = await params;
  const deleted = await deleteMixPreset(sceneId, presetId);
  if (!deleted) {
    return NextResponse.json({ error: "Mix preset not found" }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}
