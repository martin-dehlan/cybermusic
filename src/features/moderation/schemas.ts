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
