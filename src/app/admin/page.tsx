import type { Metadata } from "next";
import { Suspense } from "react";
import NotFound from "@/app/not-found";
import { ModerationPage, ModerationPlaceholder } from "@/features/moderation/components/ModerationPage";

export const metadata: Metadata = { title: "Moderation", robots: { index: false, follow: false } };

// A static shell without data (docs/architecture.md, Server bundle and CPU). The rows come from
// /api/admin/moderation, which answers admins only; anyone else sees the 404 page. Suspense
// because the page reads ?list= in the browser.
export default function AdminPage() {
  return (
    <Suspense fallback={<ModerationPlaceholder />}>
      <ModerationPage notFound={<NotFound />} />
    </Suspense>
  );
}
