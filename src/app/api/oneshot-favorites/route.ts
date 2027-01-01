import { NextResponse } from "next/server";
import { z } from "zod";
import { listOneShotFavorites, setOneShotFavorites } from "@/lib/db/queries";

const favoritesSchema = z.object({
  favorites: z
    .array(
      z.object({
        position: z.number().int().min(1).max(6),
        setId: z.string().uuid(),
        slotIndex: z.number().int().min(1).max(20),
      })
    )
    .max(6)
    .refine((rows) => new Set(rows.map((r) => r.position)).size === rows.length, {
      message: "Positions must differ",
    }),
});

export async function GET() {
  return NextResponse.json({ favorites: await listOneShotFavorites() });
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = favoritesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid favorites payload", issues: parsed.error.issues },
      { status: 400 }
    );
  }
  await setOneShotFavorites(parsed.data.favorites);
  return NextResponse.json({ favorites: parsed.data.favorites });
}
