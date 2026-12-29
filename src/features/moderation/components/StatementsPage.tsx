"use client";

import Link from "next/link";
import { Skeleton } from "@/components/ui/Skeleton";
import { useStatements } from "../hooks/useStatements";
import { CONTACT_EMAIL, mailto, STATEMENT_TEXT } from "../legal";
import type { StatementItem } from "../schemas";
import { dateTime, FOCUS, reasonText } from "./common";

const BUTTON = `inline-block px-3 py-1.5 border border-zinc-700 rounded-lg text-sm hover:bg-zinc-800 transition ${FOCUS}`;

/** Why something of the signed-in user was taken down (M6.5). */
export function StatementsPage() {
  return (
    <div className="w-full max-w-xl mx-auto px-4 py-8 space-y-6">
      <h1 className="text-2xl font-bold">Decisions about your content</h1>
      <Statements />
    </div>
  );
}

function Statements() {
  const { state, retry } = useStatements();
  if (state.kind === "loading") {
    return (
      <div aria-busy="true" aria-label="Loading">
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (state.kind === "signedOut") {
    return (
      <div className="space-y-3">
        <p className="text-sm text-zinc-400">Sign in to see decisions about your content.</p>
        <Link href="/login" className={`inline-block px-4 py-2 bg-white text-black rounded-lg text-sm font-medium ${FOCUS}`}>
          Sign in
        </Link>
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="space-y-3">
        <p className="text-sm text-zinc-400">The decisions could not be loaded.</p>
        <button type="button" onClick={retry} className={BUTTON}>
          Try again
        </button>
      </div>
    );
  }
  if (state.items.length === 0) return <p className="text-sm text-zinc-400">There are no decisions about your content here.</p>;
  return (
    <>
      <ul className="space-y-4">
        {state.items.map((s) => (
          <li key={s.id} className="rounded-xl border border-zinc-800 p-4">
            <Statement statement={s} />
          </li>
        ))}
      </ul>
      {state.more && <p className="text-sm text-zinc-400">Older decisions are in the data you can download from your profile.</p>}
    </>
  );
}

function Statement({ statement: s }: { statement: StatementItem }) {
  const facts: [string, string][] = [
    ["Reason", reasonText(s.reason)],
    [s.ground === "law" ? "Law it breaks" : "Rule it breaks", s.basis],
    ["Why", s.facts],
    ["How we came to it", `${s.source === "notice" ? STATEMENT_TEXT.sourceNotice : STATEMENT_TEXT.sourceOwn} ${STATEMENT_TEXT.automation}`],
    ["What it means", [s.inForce ? STATEMENT_TEXT.scope : STATEMENT_TEXT.lifted, s.filesDeleted && STATEMENT_TEXT.filesDeleted].filter(Boolean).join(" ")],
    ["If you disagree", STATEMENT_TEXT.redress],
  ];
  return (
    <div className="space-y-3">
      <div>
        <h2 className="font-medium break-words">{s.what} was taken down</h2>
        <p className="text-sm text-zinc-400">
          Decision no. {s.id}, {dateTime(s.createdAt)}
        </p>
      </div>
      {s.quote && <blockquote className="border-l-2 border-zinc-700 pl-3 text-sm whitespace-pre-line break-words">{s.quote}</blockquote>}
      <dl className="space-y-3 text-sm">
        {facts.map(([term, text]) => (
          <div key={term}>
            <dt className="text-zinc-400">{term}</dt>
            <dd className="whitespace-pre-line break-words">{text}</dd>
          </div>
        ))}
      </dl>
      <a href={mailto(CONTACT_EMAIL, `Decision no. ${s.id}`)} className={BUTTON}>
        Write to {CONTACT_EMAIL}
      </a>
    </div>
  );
}
