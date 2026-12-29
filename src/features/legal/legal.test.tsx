import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MINT_LICENCE_NOTE, RIGHTS_CONFIRMATION, UPLOAD_LICENCE_SUMMARY } from "@/lib/licence";
import { PrivacyPage } from "./components/PrivacyPage";
import { TermsPage } from "./components/TermsPage";

const text = (html: string) =>
  html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
const terms = renderToStaticMarkup(<TermsPage />);
const privacy = renderToStaticMarkup(<PrivacyPage />);

describe("terms and privacy policy", () => {
  it("the terms carry the licence wording people confirm at upload", () => {
    for (const s of [UPLOAD_LICENCE_SUMMARY, RIGHTS_CONFIRMATION, MINT_LICENCE_NOTE]) expect(text(terms)).toContain(s);
  });

  it("every section is on the page for the lawyer", () => {
    const doc = readFileSync("docs/legal/terms-and-privacy.md", "utf8");
    const headings = [...(terms + privacy).matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((m) => text(m[1]));
    expect(headings.length).toBeGreaterThan(20);
    for (const h of headings) expect(doc).toContain(`| ${h} |`);
  });

  // Each of these gets personal data in the code; dropping one from the policy makes it wrong.
  it.each(["Cloudflare", "Pinata", "ipfs.io", "dweb.link", "Google", "GitHub", "Base"])("the policy names %s", (name) => {
    expect(text(privacy)).toContain(name);
  });
});
