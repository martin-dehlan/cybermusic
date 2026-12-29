/**
 * Every sentence with legal weight on /notice, on /statements and in the answer to a notice (M6.5, #44).
 * Drafts by the project, not by a lawyer: docs/legal/notice-and-action.md lists them with what
 * a lawyer should check. legal.test.ts fails when a sentence here is missing there.
 */
export const CONTACT_EMAIL = "cyb4rmusicclub@gmail.com";

export const NOTICE_TEXT = {
  intro: "Tell us about something on Cybermusic that you think is illegal. You don't need an account.",
  contact: "Users and authorities can also write to this address:",
  receipt: "You get a number for your notice as soon as you send it.",
  decision: "A person reads your notice and decides whether the content stays. No automated tool decides.",
  answer: "If you gave an email address, we write to you with the decision and what you can do if you disagree. Spam gets no answer.",
  uploader: "If we take something down, we tell its uploader why. We don't tell them who sent the notice, unless the law requires it.",
  privacy: "We use your name and email address only to handle this notice.",
  anonymous: "You can leave out your name and email address, because this is about sexual abuse of a child.",
  received: "We received your notice",
  keepNumber: "Write the number down: you need it if you ask us about this notice.",
  goodFaith: "I believe in good faith that what I say in this notice is correct and complete.",
} as const;

export const STATEMENT_TEXT = {
  scope: "It is no longer shown on Cybermusic, in any country. There is no end date.",
  lifted: "This takedown was lifted.",
  filesDeleted: "We removed its files from the song.",
  sourceNotice: "We looked at it because someone reported it.",
  sourceOwn: "We found it ourselves.",
  automation: "A person made this decision. No automated tool found the content or decided about it.",
  redress: "If you think this is wrong, write to us and name the decision number. A person looks at it again. You can also go to court.",
} as const;

export const ANSWER_TEXT = {
  removed: "We took the content down. It is no longer shown on Cybermusic.",
  kept: "The content stays online.",
  gone: "The content is no longer on Cybermusic. We did not take it down.",
  automation: "A person made this decision. No automated tool was used.",
  redress: "If you disagree, reply to this mail and we look at it again. You can also go to court.",
} as const;

/** Decisions the sender is told. Spam is closed without an answer. */
export type NoticeOutcome = "removed" | "kept" | "gone";

/**
 * The mail an admin sends to whoever sent the notice. The address is not verified, so nothing the
 * sender typed is repeated: the form can't be used to send someone else a text.
 */
export function answerMail(reference: string, outcome: NoticeOutcome, answer: string): { subject: string; body: string } {
  return {
    subject: `Your notice ${reference} to Cybermusic`,
    body: [
      "Hello,",
      `we decided about your notice ${reference}. ${ANSWER_TEXT[outcome]}`,
      `Why: ${answer.trim()}`,
      ANSWER_TEXT.automation,
      ANSWER_TEXT.redress,
      "Cybermusic",
    ].join("\n\n"),
  };
}

export const mailto = (to: string, subject: string, body = "") =>
  `mailto:${encodeURIComponent(to).replace("%40", "@")}?subject=${encodeURIComponent(subject)}` +
  (body ? `&body=${encodeURIComponent(body.replace(/\n/g, "\r\n"))}` : "");
