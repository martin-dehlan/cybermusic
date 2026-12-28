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

/** Taken down by us, itself or with its song, before its owner deleted it. */
export const downThenDeleted = (t: ModerationTarget) => !t.exists && (t.isDown || t.songIsDown);
