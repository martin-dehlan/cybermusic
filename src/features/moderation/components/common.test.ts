import { describe, expect, it } from "vitest";
import type { ModerationTarget } from "../schemas";
import { deletedText, suggestedOutcome } from "./common";

const target = (exists: boolean, isDown: boolean, songIsDown: boolean) => ({ type: "comment", id: 1, exists, isDown, songIsDown }) as ModerationTarget;

describe("closing a notice", () => {
  it.each([
    ["is there", target(true, false, false), null, null],
    ["is there, its song is down", target(true, false, true), null, null],
    ["is down", target(true, true, false), "removed", null],
    ["was taken down, then deleted", target(false, true, false), "removed", /^We had taken it down/],
    ["is deleted, and its song was taken down", target(false, false, true), null, /don't know which came first/],
    ["was only deleted", target(false, false, false), "gone", /^Its owner deleted it/],
  ])("content that %s", (_name, t, outcome, text) => {
    expect(suggestedOutcome(t)).toBe(outcome);
    if (text) expect(deletedText(t)).toMatch(text);
    else expect(deletedText(t)).toBeNull();
  });

  it("suggests nothing for a link that leads nowhere here", () => {
    expect(suggestedOutcome(null)).toBeNull();
  });
});
