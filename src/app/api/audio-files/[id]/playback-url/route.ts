import { NextResponse } from "next/server";
import { getAudioFile } from "@/lib/db/queries";
import { createDownloadUrl } from "@/lib/storage";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * A freshly signed playback URL for one file. The library hands every file one
 * when it is listed, but those run out (PLAYBACK_URL_TTL_SECONDS) while a
 * session is still going; the desk asks here for a new one to stream on.
 */
export async function GET(_request: Request, { params }: RouteParams) {
  const { id } = await params;
  const file = await getAudioFile(id);
  if (!file) {
    return NextResponse.json({ error: "Audio file not found" }, { status: 404 });
  }
  return NextResponse.json(
    { playbackUrl: await createDownloadUrl(file.r2Key) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
