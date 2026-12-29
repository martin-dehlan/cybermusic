import type { Metadata } from "next";
import { TermsPage } from "@/features/legal/components/TermsPage";

export const metadata: Metadata = {
  title: "Terms of use",
  description: "The rules for using Cybermusic and the licence of the music you upload.",
};

export default function Page() {
  return <TermsPage />;
}
