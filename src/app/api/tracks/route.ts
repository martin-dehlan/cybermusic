import { NextRequest, NextResponse } from "next/server";
import { requireUserId } from "@/lib/api-auth";
import { getDb, toCamel, toCamelAll } from "@/lib/db";
import { withErrors, Conflict, NotFound } from "@/lib/api-error";
import { mayBeMinted } from "@/features/songs/minted";
import { parseJson, parseQuery } from "@/lib/api-validate";
import { createTrackSchema, tracksQuerySchema } from "@/features/songs/schemas";
import { rateLimit } from "@/lib/rate-limit";

export const GET = withErrors(async (req) => {
  const { status, instrument } = parseQuery(req as NextRequest, tracksQuerySchema);
  const db = await getDb();

  let query = "SELECT * FROM visible_tracks WHERE 1=1";
  const params: unknown[] = [];

  if (status) {
    query += " AND status = ?";
    params.push(status);
  }
  if (instrument && instrument.length > 0) {
    query += ` AND instrument IN (${instrument.map(() => "?").join(",")})`;
    params.push(...instrument);
  }

  query += " ORDER BY created_at DESC";
  const tracks = await db.all(query, ...params);
  return NextResponse.json(toCamelAll(tracks));
});

export const POST = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 60, windowMs: 60_000, scope: "track:create" });
  const userId = await requireUserId();
  const { songId, instrument } = await parseJson(req, createTrackSchema);

  const db = await getDb();
  const song = await db.first<{ status: string; meta_url: string | null }>("SELECT status, meta_url FROM visible_songs WHERE id = ?", songId);
  if (!song) throw NotFound();
  // A new track could never be filled or removed once the song may be minted (#104).
  if (mayBeMinted(song.status, song.meta_url)) throw Conflict("A song being minted cannot get new tracks");
  const result = await db.run(
    "INSERT INTO tracks (song_id, instrument, creator_id) VALUES (?, ?, ?)",
    songId,
    instrument,
    userId
  );

  const track = await db.first(
    "SELECT * FROM visible_tracks WHERE id = ?",
    result.lastInsertId
  );

  return NextResponse.json(track ? toCamel(track) : {}, { status: 201 });
});
