import type { Metadata } from "next";

// Linked from the footer of a company's marketing emails.
export const metadata: Metadata = {
  title: "Email preferences",
  description: "Unsubscribe from marketing emails.",
  robots: { index: false, follow: false },
  openGraph: { title: "Email preferences", description: "Unsubscribe from marketing emails.", images: [] },
  twitter: { card: "summary", title: "Email preferences", description: "Unsubscribe from marketing emails.", images: [] },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
