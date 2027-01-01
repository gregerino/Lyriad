import { NextResponse } from "next/server";
import { z } from "zod";
import { sceneExists, swapMixPositions } from "@/lib/db/queries";

const positionSchema = z.number().int().min(1).max(5);

const swapSchema = z
  .object({ from: positionSchema, to: positionSchema })
  .refine(({ from, to }) => from !== to, { message: "Positions must differ" });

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

  await swapMixPositions(sceneId, parsed.data.from, parsed.data.to);
  return NextResponse.json({ success: true });
}
