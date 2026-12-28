import { z } from "zod";

export const REPORT_TARGETS = ["song", "track", "comment"] as const;
export type ReportTargetType = (typeof REPORT_TARGETS)[number];

/** Stored value → what the reporter picks. */
export const REPORT_REASONS = {
  copyright: "Uses music or a recording without permission",
  abuse: "Hate, threats or harassment",
  sexual: "Sexual content",
  spam: "Spam or scam",
  other: "Something else",
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;
const reasons = Object.keys(REPORT_REASONS) as [ReportReason, ...ReportReason[]];

export const REPORT_DETAILS_MAX = 1000;

export const createReportSchema = z
  .object({
    targetType: z.enum(REPORT_TARGETS),
    targetId: z.number().int().positive(),
    reason: z.enum(reasons),
    details: z.string().trim().max(REPORT_DETAILS_MAX).optional(),
  })
  .refine((r) => r.reason !== "other" || !!r.details, {
    path: ["details"],
    message: "Say what is wrong",
  });

export type CreateReportInput = z.infer<typeof createReportSchema>;

// Admin queue (M6.4)

export const MODERATION_NOTE_MAX = 500;
const target = { targetType: z.enum(REPORT_TARGETS), targetId: z.number().int().positive() };
const note = z.string().trim().max(MODERATION_NOTE_MAX).optional();
/** `files` of the target as the admin saw it: only those are deleted, or nothing is (409). */
const files = z.string().max(100_000);

export const moderateSchema = z.discriminatedUnion("action", [
  /** Hide it for everyone. `reason` is told to the uploader, `note` stays in the log. */
  z.object({ action: z.literal("takedown"), ...target, reason: z.enum(reasons), note, deleteFiles: z.boolean().default(false), files: files.optional() }),
  /** Also delete the files of something that is down. */
  z.object({ action: z.literal("delete_files"), ...target, files, note }),
  z.object({ action: z.literal("restore"), ...target, note }),
  /** Close the reports up to the last one the admin saw; a later one stays open. */
  z.object({ action: z.literal("dismiss"), ...target, lastReportId: z.number().int().positive(), note }),
]);
export type ModerateInput = z.infer<typeof moderateSchema>;
export type ModerationAction = ModerateInput["action"];

export const MODERATION_LISTS = ["reports", "takedowns", "log"] as const;
export type ModerationListName = (typeof MODERATION_LISTS)[number];

export const moderationQuerySchema = z.object({
  list: z.enum(MODERATION_LISTS),
  /** Takedowns and log: only entries older than this action id. */
  before: z.coerce.number().int().positive().optional(),
});

/** The reported or handled thing as it is now. */
export interface ModerationTarget {
  type: ReportTargetType;
  id: number;
  /** False: its owner deleted it. The other fields are then empty. */
  exists: boolean;
  /** The song's name, the track's instrument, the comment's text. */
  label: string;
  songId: number | null;
  songName: string | null;
  uploaderName: string | null;
  /** A track's audio, or a song's mix. */
  audioUrl: string | null;
  /** A track of a song with a mix: the mix may contain it, and stays. */
  mayBeInMix: boolean;
  isDown: boolean;
  /** Its song is down, so it is hidden too. */
  songIsDown: boolean;
  /** The song may be minted (#104): its files are never deleted. */
  filesLocked: boolean;
  /** Its file URLs, to send back with a decision to delete them. */
  files: string;
}

export interface ReportEntry {
  id: number;
  reason: string;
  details: string | null;
  createdAt: number;
  /** A track got new audio after this report. */
  audioReplaced: boolean;
}

export interface QueueItem {
  target: ModerationTarget;
  reportCount: number;
  lastReportId: number;
  /** The newest ones; `reportCount` counts all. */
  reports: ReportEntry[];
}

export interface ActionEntry {
  id: number;
  action: ModerationAction;
  target: ModerationTarget;
  adminName: string | null;
  reason: string | null;
  note: string | null;
  createdAt: number;
}

export interface TakedownItem extends ActionEntry {
  /** Files of it that we still host. */
  filesLeft: number;
}

export interface ModerationList<T> {
  items: T[];
  /** More than these exist. */
  more: boolean;
}

export interface ModerateResult {
  /** Null: no files were to be deleted. */
  files: { deleted: number; keptInUse: number; failed: number } | null;
}
