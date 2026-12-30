import { NextResponse } from "next/server";
import { z } from "zod";
import { sceneExists, swapMusicSlots } from "@/lib/db/queries";

const slotIndexSchema = z.number().int().min(1).max(10);

const swapSchema = z
  .object({ from: slotIndexSchema, to: slotIndexSchema })
  .refine(({ from, to }) => from !== to, { message: "Slots must differ" });

type RouteParams = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: RouteParams) {
  const { id: sceneId } = await params;

  const body = await request.json().catch(() => null);
  const parsed = swapSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid swap payload", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  if (!(await sceneExists(sceneId))) {
    return NextResponse.json({ error: "Scene not found" }, { status: 404 });
  }

  await swapMusicSlots(sceneId, parsed.data.from, parsed.data.to);
  return NextResponse.json({ success: true });
}
