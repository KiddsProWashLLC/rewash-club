import type { Metadata } from "next";

// A customer's private link, sent in the company's name. The link preview in
// a text or email shows this, so it must not say "ReWash Club" and must not
// be indexed by search engines.
export const metadata: Metadata = {
  title: "Your invoice",
  description: "View your invoice and pay it securely.",
  robots: { index: false, follow: false },
  openGraph: { title: "Your invoice", description: "View your invoice and pay it securely.", images: [] },
  twitter: { card: "summary", title: "Your invoice", description: "View your invoice and pay it securely.", images: [] },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
