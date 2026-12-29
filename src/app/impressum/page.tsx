import type { Metadata } from "next";
import { ImpressumPage } from "@/features/legal/components/ImpressumPage";

export const metadata: Metadata = {
  title: "Impressum",
  description: "Who runs Cybermusic and how to reach them.",
  robots: { index: false, follow: true }, // a private person's address
};

export default function Page() {
  return <ImpressumPage />;
}
