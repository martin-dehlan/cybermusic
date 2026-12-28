"use client";

import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Skeleton } from "@/components/ui/Skeleton";
import { CONTACT_EMAIL, NOTICE_TEXT } from "../legal";
import { NOTICE_CATEGORIES, NOTICE_LIMITS, type NoticeCategory } from "../schemas";
import { FOCUS } from "./common";

const INPUT = `w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-base sm:text-sm ${FOCUS}`;

const ERRORS: Record<number, string> = {
  400: "Something in the form is missing or not valid. Check the link, your explanation, your name and your email address.",
  413: "The text is too long. Shorten it, or write to us by email.",
  429: "You sent several notices in a short time. Try again in an hour, or write to us by email.",
  503: "The form can't take more notices today. Write to us by email instead.",
};
const FAILED = "The notice could not be sent. Try again, or write to us by email.";

/** Public notice of illegal content (M6.5): contact address, what happens next, and the form. */
export function NoticePage() {
  const [reference, setReference] = useState<string | null>(null);
  return (
    <div className="w-full max-w-xl mx-auto px-4 py-8 space-y-8">
      {reference ? (
        <Sent reference={reference} />
      ) : (
        <>
          <div className="space-y-3">
            <h1 className="text-2xl font-bold">Report illegal content</h1>
            <p className="text-zinc-300">{NOTICE_TEXT.intro}</p>
            <p className="text-zinc-300">
              {NOTICE_TEXT.contact} <ContactLink />
            </p>
          </div>
          {/* Only the form waits for the browser (?about=): the rest is in the static page. */}
          <Suspense fallback={<Skeleton className="h-96" />}>
            <NoticeForm onSent={setReference} />
          </Suspense>
          <section className="space-y-2">
            <h2 className="font-semibold">What happens next</h2>
            <ul className="list-disc pl-5 space-y-1 text-sm text-zinc-300">
              <li>{NOTICE_TEXT.receipt}</li>
              <li>{NOTICE_TEXT.decision}</li>
              <li>{NOTICE_TEXT.answer}</li>
              <li>{NOTICE_TEXT.uploader}</li>
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

const ContactLink = () => (
  <a href={`mailto:${CONTACT_EMAIL}`} className={`underline underline-offset-4 break-words ${FOCUS}`}>
    {CONTACT_EMAIL}
  </a>
);

function Sent({ reference }: { reference: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The form with the focused button is gone.
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="space-y-3">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold focus:outline-none">
        {NOTICE_TEXT.received}
      </h1>
      <p className="text-zinc-300">
        Its number is <strong className="font-mono text-white">{reference}</strong>. {NOTICE_TEXT.keepNumber}
      </p>
      <p className="text-sm text-zinc-300">{NOTICE_TEXT.decision}</p>
      <p className="text-sm text-zinc-300">{NOTICE_TEXT.answer}</p>
      <p className="text-sm text-zinc-300">
        Questions: <ContactLink />
      </p>
    </div>
  );
}

function NoticeForm({ onSent }: { onSent: (reference: string) => void }) {
  // Set by "Send a legal notice" in the report dialog. Only fills the field; the sender sees and can change it.
  const about = (useSearchParams().get("about") ?? "").slice(0, NOTICE_LIMITS.location);
  const [category, setCategory] = useState<NoticeCategory | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const mayBeAnonymous = category === "child";

  const send = async (form: HTMLFormElement) => {
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? "");
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/notices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          location: field("location"),
          explanation: field("explanation"),
          name: field("name"),
          email: field("email"),
          goodFaith: data.get("goodFaith") === "on",
        }),
      });
      if (!res.ok) {
        setError(ERRORS[res.status] ?? FAILED);
        return;
      }
      onSent(((await res.json()) as { reference: string }).reference);
    } catch {
      setError(FAILED);
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!sending) void send(e.currentTarget);
      }}
      className="space-y-5"
    >
      <Field id={`${id}-location`} label="Link to the content" hint="Open the song and copy the address from your browser. More links go into your explanation.">
        <input
          id={`${id}-location`}
          aria-describedby={`${id}-location-hint`}
          name="location"
          type="url"
          required
          defaultValue={about}
          maxLength={NOTICE_LIMITS.location}
          placeholder="https://"
          autoComplete="off"
          className={INPUT}
        />
      </Field>
      <fieldset>
        <legend className="mb-1 text-sm text-zinc-300">What is it about?</legend>
        {(Object.entries(NOTICE_CATEGORIES) as [NoticeCategory, string][]).map(([value, label]) => (
          <label key={value} className="flex items-center gap-3 py-1.5 text-sm cursor-pointer">
            <input
              type="radio"
              name="category"
              value={value}
              required
              checked={category === value}
              onChange={() => setCategory(value)}
              className={`h-5 w-5 shrink-0 accent-green-600 ${FOCUS}`}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <Field
        id={`${id}-explanation`}
        label="Why is it illegal?"
        hint="Say which part you mean (the song, a track or a comment), and which law or right it breaks if you know. For copyright, name the work and who owns it."
      >
        <textarea
          id={`${id}-explanation`}
          aria-describedby={`${id}-explanation-hint`}
          name="explanation"
          rows={6}
          required
          minLength={NOTICE_LIMITS.explanationMin}
          maxLength={NOTICE_LIMITS.explanation}
          className={INPUT}
        />
      </Field>
      {mayBeAnonymous && (
        <p role="status" className="text-sm text-zinc-300">
          {NOTICE_TEXT.anonymous}
        </p>
      )}
      <Field id={`${id}-name`} label={mayBeAnonymous ? "Your name or organisation (optional)" : "Your name or organisation"}>
        <input id={`${id}-name`} name="name" required={!mayBeAnonymous} maxLength={NOTICE_LIMITS.name} autoComplete="name" className={INPUT} />
      </Field>
      <Field id={`${id}-email`} label={mayBeAnonymous ? "Your email address (optional)" : "Your email address"} hint={NOTICE_TEXT.privacy}>
        <input
          id={`${id}-email`}
          aria-describedby={`${id}-email-hint`}
          name="email"
          type="email"
          required={!mayBeAnonymous}
          maxLength={NOTICE_LIMITS.email}
          autoComplete="email"
          className={INPUT}
        />
      </Field>
      <label className="flex items-start gap-3 text-sm cursor-pointer">
        <input type="checkbox" name="goodFaith" required className={`mt-0.5 h-5 w-5 shrink-0 accent-green-600 ${FOCUS}`} />
        {NOTICE_TEXT.goodFaith}
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error} <ContactLink />
        </p>
      )}
      <button
        type="submit"
        disabled={sending}
        className={`px-5 py-2.5 bg-white text-black rounded-lg text-sm font-medium hover:bg-zinc-200 disabled:opacity-50 disabled:pointer-events-none transition ${FOCUS}`}
      >
        {sending ? "Sending…" : "Send notice"}
      </button>
    </form>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm text-zinc-300">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-zinc-400">
          {hint}
        </p>
      )}
    </div>
  );
}
