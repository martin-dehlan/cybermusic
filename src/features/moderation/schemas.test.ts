import { describe, expect, it } from "vitest";
import { createReportSchema, REPORT_DETAILS_MAX } from "./schemas";

const ok = (v: unknown) => createReportSchema.safeParse(v).success;
const base = { targetType: "song", targetId: 1, reason: "spam" };

describe("createReportSchema", () => {
  it("takes songs, tracks and comments, and nothing else", () => {
    for (const targetType of ["song", "track", "comment"]) expect(ok({ ...base, targetType })).toBe(true);
    expect(ok({ ...base, targetType: "user" })).toBe(false);
  });

  it("refuses a bad id or an unknown reason", () => {
    for (const targetId of [0, -1, 1.5, "1", undefined]) expect(ok({ ...base, targetId })).toBe(false);
    expect(ok({ ...base, reason: "because" })).toBe(false);
  });

  it("needs details for 'other' only, and caps them", () => {
    expect(ok({ ...base, reason: "other" })).toBe(false);
    expect(ok({ ...base, reason: "other", details: "   " })).toBe(false);
    expect(ok({ ...base, reason: "other", details: "It is a jingle" })).toBe(true);
    expect(ok({ ...base, details: "x".repeat(REPORT_DETAILS_MAX) })).toBe(true);
    expect(ok({ ...base, details: "x".repeat(REPORT_DETAILS_MAX + 1) })).toBe(false);
  });
});
