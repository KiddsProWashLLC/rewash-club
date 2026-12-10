import type { Metadata } from "next";

// A customer's private link, sent in the company's name. The link preview in
// a text or email shows this, so it must not say "ReWash Club" and must not
// be indexed by search engines.
export const metadata: Metadata = {
  title: "Your estimate",
  description: "View your estimate and choose an option.",
  robots: { index: false, follow: false },
  openGraph: { title: "Your estimate", description: "View your estimate and choose an option.", images: [] },
  twitter: { card: "summary", title: "Your estimate", description: "View your estimate and choose an option.", images: [] },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
