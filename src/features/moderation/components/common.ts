import { ANSWER_TEXT } from "../legal";
import { REPORT_REASONS, type CloseNoticeInput, type ModerationTarget, type ReportReason } from "../schemas";

const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2";
export const FOCUS = `${RING} focus-visible:ring-offset-black`;
export const FOCUS_IN_DIALOG = `${RING} focus-visible:ring-offset-zinc-900`;

/** `Song "Night drive"`, `Bass on "Night drive"`, `Comment on "Night drive"`. */
export function targetTitle(t: ModerationTarget): string {
  if (!t.exists) return `Deleted ${t.type} (no. ${t.id})`;
  if (t.type === "song") return `Song "${t.songName}"`;
  return `${t.type === "track" ? t.label : "Comment"} on "${t.songName}"`;
}

export const reasonText = (reason: string) => REPORT_REASONS[reason as ReportReason] ?? reason;

export const dateTime = (s: number) => new Date(s * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** How a notice was decided, as admins see it. */
export const OUTCOMES: Record<CloseNoticeInput["outcome"], string> = {
  removed: ANSWER_TEXT.removed,
  kept: ANSWER_TEXT.kept,
  gone: ANSWER_TEXT.gone,
  spam: "It is spam. Nobody gets an answer.",
};

/**
 * Why there is nothing left to take down; null when it is still there. We only claim a takedown of
 * the thing itself: nobody knows whether a part was deleted before or after its song went down.
 */
export function deletedText(t: ModerationTarget): string | null {
  if (t.exists) return null;
  if (t.isDown) return "We had taken it down, then it was deleted.";
  if (t.songIsDown) return "It is deleted, and its song was taken down. We don't know which came first.";
  return "Its owner deleted it, so there is nothing left to take down.";
}

/** The outcome to start with when a notice about `t` is closed; null when the admin has to choose. */
export function suggestedOutcome(t: ModerationTarget | null): CloseNoticeInput["outcome"] | null {
  if (!t) return null;
  if (t.isDown) return "removed";
  return t.exists || t.songIsDown ? null : "gone";
}
