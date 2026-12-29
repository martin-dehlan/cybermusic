import type { Metadata } from "next";
import { PrivacyPage } from "@/features/legal/components/PrivacyPage";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "What Cybermusic stores about you, who else gets it, and how to delete it.",
};

export default function Page() {
  return <PrivacyPage />;
}
