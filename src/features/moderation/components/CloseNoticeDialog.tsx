"use client";

import { useId, useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { sendNoticeClosed } from "../hooks/useModeration";
import { answerMail, CONTACT_EMAIL, mailto } from "../legal";
import { NOTICE_LIMITS, type CloseNoticeInput, type NoticeItem } from "../schemas";
import { downThenDeleted, FOCUS_IN_DIALOG as FOCUS, OUTCOMES } from "./common";

const ERRORS: Record<number, string> = {
  401: "You are signed out. Sign in again, then retry.",
  403: "Your account is not an admin any more.",
  409: "Someone closed this notice in the meantime.",
};

interface CloseNoticeDialogProps {
  /** Null = closed. */
  notice: NoticeItem | null;
  onClose: () => void;
  onDone: () => void;
}

/** Answer whoever sent a notice, from the admin's own mail program, and close it (M6.5). */
export function CloseNoticeDialog({ notice, onClose, onDone }: CloseNoticeDialogProps) {
  return (
    <Dialog open={notice !== null} onClose={onClose} title={notice ? `Close notice ${notice.reference}` : undefined}>
      {notice && <CloseNoticeForm key={notice.id} notice={notice} onClose={onClose} onDone={onDone} />}
    </Dialog>
  );
}

function suggested(target: NoticeItem["target"]): CloseNoticeInput["outcome"] | null {
  if (!target) return null;
  if (target.isDown || downThenDeleted(target)) return "removed";
  return target.exists ? null : "gone";
}

function CloseNoticeForm({ notice, onClose, onDone }: { notice: NoticeItem; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [outcome, setOutcome] = useState<CloseNoticeInput["outcome"] | null>(suggested(notice.target));
  const [answer, setAnswer] = useState("");
  const [answered, setAnswered] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const spam = outcome === "spam";
  const ready = outcome !== null && (spam || answer.trim() !== "");
  const mail = ready && !spam ? answerMail(notice.reference, outcome, answer) : null;
  const { target } = notice;
  const stillUp = (outcome === "removed" || outcome === "gone") && target?.exists && !target.isDown && !target.songIsDown;

  const send = async () => {
    if (!outcome) return;
    setSending(true);
    setError(null);
    const status = await sendNoticeClosed({ id: notice.id, outcome, answer: spam ? "" : answer });
    setSending(false);
    if (status !== 200) {
      setError(ERRORS[status] ?? "That did not work. Try again.");
      return;
    }
    toast("Notice closed", "success");
    onDone();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!sending) void send();
      }}
      className="space-y-4"
    >
      <fieldset>
        <legend className="mb-1 text-sm text-zinc-300">Decision</legend>
        {(Object.entries(OUTCOMES) as [CloseNoticeInput["outcome"], string][]).map(([value, text]) => (
          <label key={value} className="flex items-center gap-3 py-1.5 text-sm cursor-pointer">
            <input
              type="radio"
              name={`${id}-outcome`}
              required
              checked={outcome === value}
              onChange={() => {
                setOutcome(value);
                setAnswered(false); // another answer than the one sent
              }}
              className="h-5 w-5 shrink-0 accent-green-600"
            />
            {text}
          </label>
        ))}
      </fieldset>
      {outcome === "gone" && target && downThenDeleted(target) && (
        <p role="status" className="text-sm text-amber-400">
          We had taken it down before it was deleted. Say that we took it down.
        </p>
      )}
      {stillUp && (
        <p role="status" className="text-sm text-amber-400">
          The {target.type} the link points at is still up.{" "}
          {outcome === "removed" ? "Take it down first, unless you took down another part." : "Choose this only if the notice is about another part."}
        </p>
      )}
      {!spam && (
        <div>
          <label htmlFor={`${id}-answer`} className="mb-1 block text-sm text-zinc-300">
            Why (the sender reads this)
          </label>
          <textarea
            id={`${id}-answer`}
            value={answer}
            onChange={(e) => {
              setAnswer(e.target.value);
              setAnswered(false);
            }}
            rows={3}
            required
            maxLength={NOTICE_LIMITS.answer}
            className={`w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm ${FOCUS}`}
          />
        </div>
      )}
      {notice.email && mail && (
        <div className="space-y-3">
          <p className="text-sm text-zinc-300">Send this answer from {CONTACT_EMAIL} before you close the notice. The app sends no mail itself.</p>
          <pre className="max-h-40 overflow-y-auto rounded-lg border border-zinc-700 p-3 text-xs whitespace-pre-wrap break-words font-sans" tabIndex={0} aria-label="The answer">
            {mail.body}
          </pre>
          <a href={mailto(notice.email, mail.subject, mail.body)} className={`text-sm underline underline-offset-4 break-all ${FOCUS}`}>
            Write to {notice.email}
          </a>
          <label className="flex items-center gap-3 text-sm cursor-pointer">
            <input
              type="checkbox"
              required
              checked={answered}
              onChange={(e) => setAnswered(e.target.checked)}
              className="h-5 w-5 shrink-0 accent-green-600"
            />
            I sent the answer
          </label>
        </div>
      )}
      {!notice.email && !spam && <p className="text-sm text-zinc-300">The sender gave no email address, so nobody gets an answer.</p>}
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={`px-4 py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-sm transition ${FOCUS}`}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={sending || !ready || (!spam && !!notice.email && !answered)}
          className={`px-4 py-2 bg-green-700 hover:bg-green-600 disabled:opacity-50 disabled:pointer-events-none rounded-lg text-sm font-medium transition ${FOCUS}`}
        >
          {sending ? "Closing…" : "Close notice"}
        </button>
      </div>
    </form>
  );
}
