import { NextResponse } from "next/server";
import { createMixPreset, listMixPresets, sceneExists } from "@/lib/db/queries";
import { mixPresetSchema } from "./schema";


type RouteParams = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteParams) {
  const { id: sceneId } = await params;
  if (!(await sceneExists(sceneId))) {
    return NextResponse.json({ error: "Scene not found" }, { status: 404 });
  }
  const presets = await listMixPresets(sceneId);
  return NextResponse.json({ presets });
}

export async function POST(request: Request, { params }: RouteParams) {
  const { id: sceneId } = await params;
  if (!(await sceneExists(sceneId))) {
    return NextResponse.json({ error: "Scene not found" }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const parsed = mixPresetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid mix preset payload", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const preset = await createMixPreset(sceneId, parsed.data);
  return NextResponse.json({ preset }, { status: 201 });
}
