import type { ReactNode } from "react";
import Link from "next/link";
import { CONTACT_EMAIL } from "@/features/moderation/legal";

const LINK =
  "underline underline-offset-4 break-words focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black";

/** One column of text for /terms, /privacy and /impressum (M6.6). */
export function LegalPage({ title, version, children }: { title: string; version?: string; children: ReactNode }) {
  return (
    <div className="w-full max-w-xl mx-auto px-4 py-8 space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-bold">{title}</h1>
        {version && <p className="text-sm text-zinc-400">Version of {version}</p>}
      </div>
      {children}
    </div>
  );
}

/** Headings are listed in docs/legal/terms-and-privacy.md with the questions for a lawyer (legal.test.tsx). */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 text-zinc-300">
      <h2 className="font-semibold text-white">{title}</h2>
      {children}
    </section>
  );
}

export const List = ({ children }: { children: ReactNode }) => <ul className="list-disc pl-5 space-y-2">{children}</ul>;

export const Mail = () => (
  <a href={`mailto:${CONTACT_EMAIL}`} className={LINK}>
    {CONTACT_EMAIL}
  </a>
);

export const PageLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className={LINK}>
    {children}
  </Link>
);

export const OutLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
    {children}
  </a>
);
