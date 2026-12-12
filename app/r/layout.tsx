import type { Metadata } from "next";

// A customer's private review link. It speaks in the company's name, so the
// link preview must not say "ReWash Club", and it's never indexed.
export const metadata: Metadata = {
  title: "How did we do?",
  description: "Share how your service went.",
  robots: { index: false, follow: false },
  openGraph: { title: "How did we do?", description: "Share how your service went.", images: [] },
  twitter: { card: "summary", title: "How did we do?", description: "Share how your service went.", images: [] },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
