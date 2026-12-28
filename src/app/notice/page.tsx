import type { Metadata } from "next";
import { Suspense } from "react";
import { NoticePage } from "@/features/moderation/components/NoticePage";

export const metadata: Metadata = {
  title: "Report illegal content",
  description: "Tell Cybermusic about content you think is illegal. No account needed.",
};

// A static shell; Suspense because the page reads ?about= in the browser.
export default function Page() {
  return (
    <Suspense>
      <NoticePage />
    </Suspense>
  );
}
