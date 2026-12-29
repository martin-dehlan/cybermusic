import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NOTICE_CATEGORIES } from "./schemas";
import { ANSWER_TEXT, answerMail, CONTACT_EMAIL, mailto, NOTICE_TEXT, STATEMENT_TEXT } from "./legal";

const doc = readFileSync("docs/legal/notice-and-action.md", "utf8");

describe("legal texts", () => {
  it.each([...Object.values(NOTICE_TEXT), ...Object.values(STATEMENT_TEXT), ...Object.values(ANSWER_TEXT), ...Object.values(NOTICE_CATEGORIES), CONTACT_EMAIL])(
    "the page for the lawyer has: %s",
    (sentence) => expect(doc).toContain(sentence)
  );
});

describe("the answer mail", () => {
  const { subject, body } = answerMail("N-ABC", "kept", "  The licence allows it. ");

  it("says what, why, that a person decided, and what to do", () => {
    expect(subject).toBe("Your notice N-ABC to Cybermusic");
    for (const part of ["N-ABC", ANSWER_TEXT.kept, "Why: The licence allows it.", ANSWER_TEXT.automation, ANSWER_TEXT.redress]) expect(body).toContain(part);
  });

  it("an address cannot add recipients or headers to the link", () => {
    const link = mailto("a?bcc=x&cc=y@example.com", subject, "one\ntwo & three");
    expect(link).toBe("mailto:a%3Fbcc%3Dx%26cc%3Dy@example.com?subject=Your%20notice%20N-ABC%20to%20Cybermusic&body=one%0D%0Atwo%20%26%20three");
  });
});
