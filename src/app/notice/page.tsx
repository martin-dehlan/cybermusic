import type { Metadata } from "next";
import { NoticePage } from "@/features/moderation/components/NoticePage";

export const metadata: Metadata = {
  title: "Report illegal content",
  description: "Tell Cybermusic about content you think is illegal. No account needed.",
};

export default function Page() {
  return <NoticePage />;
}
