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

/** What a takedown rests on; part of the statement of reasons (M6.5). */
export const GROUNDS = { law: "It is illegal", rules: "It breaks our rules" } as const;
export type Ground = keyof typeof GROUNDS;
export const BASIS_MAX = 200;
export const FACTS_MAX = 1000;
/** How we came to it, as the uploader is told. Only the admin knows: a report may have come by mail. */
export const SOURCES = { notice: "Someone reported it", own: "We found it ourselves" } as const;
export type Source = keyof typeof SOURCES;
/** The statement of reasons the uploader reads: no takedown without one. */
const statement = {
  ground: z.enum(["law", "rules"]),
  basis: z.string().trim().min(1).max(BASIS_MAX),
  facts: z.string().trim().min(1).max(FACTS_MAX),
  source: z.enum(["notice", "own"]),
};
/** `files` of the target as the admin saw it: only those are deleted, or nothing is (409). */
const files = z.string().max(100_000);

export const moderateSchema = z.discriminatedUnion("action", [
  /** Hide it for everyone. `reason` and the statement are told to the uploader, `note` stays in the log. */
  z.object({ action: z.literal("takedown"), ...target, reason: z.enum(reasons), ...statement, note, deleteFiles: z.boolean().default(false), files: files.optional() }),
  /** Also delete the files of something that is down. */
  z.object({ action: z.literal("delete_files"), ...target, files, note }),
  z.object({ action: z.literal("restore"), ...target, note }),
  /** Close the reports up to the last one the admin saw; a later one stays open. */
  z.object({ action: z.literal("dismiss"), ...target, lastReportId: z.number().int().positive(), note }),
]);
export type ModerateInput = z.infer<typeof moderateSchema>;
export type ModerationAction = ModerateInput["action"];

export const MODERATION_LISTS = ["notices", "reports", "takedowns", "log", "closed_notices"] as const;
export type ModerationListName = (typeof MODERATION_LISTS)[number];

export const moderationQuerySchema = z.object({
  list: z.enum(MODERATION_LISTS),
  /** The id of the last entry on screen: the page after it. Not for reports. */
  before: z.coerce.number().int().positive().optional(),
});

/** The reported or handled thing as it is now. */
export interface ModerationTarget {
  type: ReportTargetType;
  id: number;
  /** False: its owner deleted it. The other fields are then empty, except what is said about takedowns. */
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
  /** Someone other than the admin who reads this reported it. */
  reportedByOthers: boolean;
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

// Notices of illegal content, from anyone (M6.5)

/** Stored value → what the sender picks. */
export const NOTICE_CATEGORIES = {
  copyright: "Copyright or related rights",
  privacy: "Privacy, or use of a name or picture",
  hate: "Hate speech or threats",
  child: "Sexual abuse of a child",
  fraud: "Fraud or scam",
  other: "Something else that is illegal",
} as const;
export type NoticeCategory = keyof typeof NOTICE_CATEGORIES;

export const NOTICE_LIMITS = { location: 1000, explanationMin: 20, explanation: 5000, name: 200, email: 254, answer: 1000 } as const;
/** Bytes of a whole request: every field at its limit in 4-byte characters, and some room. */
export const NOTICE_BODY_MAX = 32_000;

/** Control characters (line breaks and tabs are fine in long texts). */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const text = (max: number) => z.string().trim().max(max).refine((s) => !CONTROL.test(s), "Contains control characters");
const oneLine = (max: number) => text(max).refine((s) => !/[\r\n\t]/.test(s), "Must be one line");
/** An empty field counts as left out. */
const blankIsMissing = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

function isWebLink(s: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(s).protocol);
  } catch {
    return false;
  }
}

export const createNoticeSchema = z
  .strictObject({
    category: z.enum(Object.keys(NOTICE_CATEGORIES) as [NoticeCategory, ...NoticeCategory[]]),
    location: oneLine(NOTICE_LIMITS.location).refine(isWebLink, "Must be a full link"),
    explanation: text(NOTICE_LIMITS.explanation).min(NOTICE_LIMITS.explanationMin),
    name: z.preprocess(blankIsMissing, oneLine(NOTICE_LIMITS.name).optional()),
    email: z.preprocess(blankIsMissing, oneLine(NOTICE_LIMITS.email).pipe(z.email()).optional()),
    goodFaith: z.literal(true),
  })
  // Nobody has to give their name to report the sexual abuse of a child.
  .refine((n) => n.category === "child" || !!n.name, { path: ["name"], message: "Say who you are" })
  .refine((n) => n.category === "child" || !!n.email, { path: ["email"], message: "Give an email address" });
export type CreateNoticeInput = z.infer<typeof createNoticeSchema>;

export const closeNoticeSchema = z
  .strictObject({
    id: z.number().int().positive(),
    outcome: z.enum(["removed", "kept", "gone", "spam"]),
    answer: text(NOTICE_LIMITS.answer),
  })
  // Spam gets no answer; everything else needs one.
  .refine((n) => (n.outcome === "spam") === (n.answer === ""), { path: ["answer"], message: "Say why" });
export type CloseNoticeInput = z.infer<typeof closeNoticeSchema>;

/** A notice as admins see it. */
export interface NoticeItem {
  id: number;
  reference: string;
  category: string;
  location: string;
  explanation: string;
  name: string | null;
  email: string | null;
  createdAt: number;
  /** Null: the link is not a song, track or comment of ours. */
  target: ModerationTarget | null;
  /** Null: still open. */
  closed: { at: number; adminName: string | null; outcome: CloseNoticeInput["outcome"]; answer: string } | null;
}

/** A statement of reasons as its uploader reads it. */
export interface StatementItem {
  /** The number of the takedown in the log. */
  id: number;
  what: string;
  quote: string | null;
  reason: string;
  ground: Ground;
  basis: string;
  facts: string;
  source: Source;
  inForce: boolean;
  filesDeleted: boolean;
  createdAt: number;
}
