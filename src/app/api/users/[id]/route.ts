import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { withErrors, NotFound } from "@/lib/api-error";
import { getPublicProfile } from "@/features/profile/server/profile";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrors<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  const profile = await getPublicProfile(await getDb(), id);
  if (!profile) throw NotFound();
  return NextResponse.json(profile);
});
