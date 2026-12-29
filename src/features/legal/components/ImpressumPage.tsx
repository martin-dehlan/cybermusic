"use client";

import { Skeleton } from "@/components/ui/Skeleton";
import { useImpressum } from "../hooks/useImpressum";
import { LegalPage, Mail, Section } from "./LegalPage";

/** Who runs the site (M6.6). A static shell: the name and address come from /api/impressum, never from git. */
export function ImpressumPage() {
  return (
    <LegalPage title="Impressum">
      <Section title="Who runs Cybermusic">
        <Provider />
      </Section>
      <Section title="Contact">
        <p>
          Email: <Mail />
        </p>
      </Section>
    </LegalPage>
  );
}

function Provider() {
  const { state, retry } = useImpressum();
  if (state.kind === "loading") {
    return (
      <div aria-busy="true" aria-label="Loading">
        <Skeleton className="h-24" />
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="space-y-3">
        <p>The name and address could not be loaded. Try again, or write to us by email.</p>
        <button
          type="button"
          onClick={retry}
          className="px-4 py-2 border border-zinc-700 rounded-lg text-sm hover:bg-zinc-800 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
        >
          Try again
        </button>
      </div>
    );
  }
  const { name, address } = state.impressum;
  return (
    <address className="not-italic break-words">
      {[name, ...address].map((line, i) => (
        <span key={i} className="block">
          {line}
        </span>
      ))}
    </address>
  );
}
