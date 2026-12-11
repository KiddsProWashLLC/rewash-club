import type { Metadata } from "next";

// A company's public quote request form, shared from its website, Facebook
// or Google profile. It speaks in the company's name, so the link preview
// must not say "ReWash Club".
export const metadata: Metadata = {
  title: "Request a free quote",
  description: "Tell us about your property and we'll send you a free quote.",
  robots: { index: false, follow: false },
  openGraph: { title: "Request a free quote", description: "Tell us about your property and we'll send you a free quote.", images: [] },
  twitter: { card: "summary", title: "Request a free quote", description: "Tell us about your property and we'll send you a free quote.", images: [] },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
