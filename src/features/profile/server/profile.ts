import type { Db } from "@/lib/db";
import { DELETED_USER_ID } from "@/lib/deleted-user";
import type { ProfileUpdate, PublicProfile } from "../schemas";

/** The public view of a user: no email, no sign-in method. */
export async function getPublicProfile(db: Db, id: string): Promise<PublicProfile | null> {
  if (id === DELETED_USER_ID) return null; // the placeholder of deleted accounts is no profile
  const row = await db.first<{
    id: string;
    name: string | null;
    address: string | null;
    bio: string | null;
    avatar: string | null;
    created_at: number;
  }>("SELECT id, name, address, bio, avatar, created_at FROM users WHERE id = ?", id);
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    bio: row.bio,
    avatar: row.avatar,
    createdAt: row.created_at,
  };
}

/** Apply a validated update to the user's own row. Returns false if the user no longer exists. */
export async function updateProfile(db: Db, userId: string, update: ProfileUpdate): Promise<boolean> {
  // Column names come from this fixed list, never from the request.
  const columns = (["name", "bio", "avatar"] as const).filter((k) => update[k] !== undefined);
  if (columns.length === 0) return true;
  const { changes } = await db.run(
    `UPDATE users SET ${columns.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`,
    ...columns.map((c) => update[c] ?? null),
    userId
  );
  return changes === 1;
}
