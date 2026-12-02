import { auth } from "@/lib/auth";
import { Unauthorized } from "./api-error";

/**
 * The signed-in user's id, from the Auth.js session only. Never from a header, query or body:
 * a client-supplied id lets anyone act as anyone.
 */
export async function getUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

export async function requireUserId(): Promise<string> {
  const id = await getUserId();
  if (!id) throw Unauthorized();
  return id;
}
