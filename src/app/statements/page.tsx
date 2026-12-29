import type { Metadata } from "next";
import { StatementsPage } from "@/features/moderation/components/StatementsPage";

export const metadata: Metadata = { title: "Decisions about your content", robots: { index: false, follow: false } };

// A static shell without data; the statements come from /api/statements, each user's own only.
export default function Page() {
  return <StatementsPage />;
}
