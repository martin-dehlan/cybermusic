import { NextRequest, NextResponse } from "next/server";
import { requireUserId } from "@/lib/api-auth";
import { getDb, toCamel, toCamelAll } from "@/lib/db";
import { withErrors } from "@/lib/api-error";
import { parseJson, parseQuery } from "@/lib/api-validate";
import { COVER_IMAGES } from "@/features/songs/covers";
import { createSongSchema, songsQuerySchema } from "@/features/songs/schemas";
import { rateLimit } from "@/lib/rate-limit";

export const GET = withErrors(async (req) => {
  const { creator } = parseQuery(req as NextRequest, songsQuerySchema);
  const db = await getDb();

  const songs = creator
    ? await db.all("SELECT * FROM visible_songs WHERE creator_id = ? ORDER BY created_at DESC", creator)
    : await db.all("SELECT * FROM visible_songs ORDER BY created_at DESC");

  const withTracks = await Promise.all(
    songs.map(async (song) => {
      const tracks = await db.all(
        "SELECT id, instrument, status, ipfs_url FROM visible_tracks WHERE song_id = ?",
        song.id as number
      );
      return { ...toCamel(song), tracks: toCamelAll(tracks) };
    })
  );

  return NextResponse.json(withTracks);
});

export const POST = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 30, windowMs: 60_000, scope: "song:create" });
  const userId = await requireUserId();
  const { name, duration, bpm, genre } = await parseJson(req, createSongSchema);

  const db = await getDb();
  const image = COVER_IMAGES[Math.floor(Math.random() * COVER_IMAGES.length)];

  const result = await db.run(
    "INSERT INTO songs (name, duration, bpm, image, creator_id, genre) VALUES (?, ?, ?, ?, ?, ?)",
    name,
    duration,
    bpm,
    image,
    userId,
    genre ?? null
  );

  const song = await db.first(
    "SELECT * FROM visible_songs WHERE id = ?",
    result.lastInsertId
  );

  return NextResponse.json(song ? toCamel(song) : {}, { status: 201 });
});
