import type { Metadata } from "next";

// A company's public reviews page and website widget. Speaks in the
// company's name, so the preview must not say "ReWash Club".
export const metadata: Metadata = {
  title: "Customer reviews",
  description: "What customers say.",
  openGraph: { title: "Customer reviews", description: "What customers say.", images: [] },
  twitter: { card: "summary", title: "Customer reviews", description: "What customers say.", images: [] },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
