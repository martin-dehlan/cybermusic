import type { Metadata } from "next";
import NotFound from "@/app/not-found";
import { ModerationPage } from "@/features/moderation/components/ModerationPage";

export const metadata: Metadata = { title: "Moderation", robots: { index: false, follow: false } };

// A static shell without data (docs/architecture.md, Server bundle and CPU). The rows come from
// /api/admin/moderation, which answers admins only; anyone else sees the 404 page.
export default function AdminPage() {
  return <ModerationPage notFound={<NotFound />} />;
}
