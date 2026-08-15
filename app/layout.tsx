import type { Metadata } from "next";
import "./globals.css";
import "./ui-polish.css";
import "./workspace-settings.css";
import "./workspace-domain.css";
import "./platform-brand.css";
import "./logo-uploader.css";
import "./tenant-theme.css";
import "./onboarding-guide.css";
import "./template-settings.css";
import LegacyHostRedirect from "./legacy-host-redirect";

export const metadata: Metadata = {
  metadataBase: new URL("https://rewashclub.com"),
  title: "ReWash Club | Service Plan Portal",
  description: "A premium service-plan operations and member portal for exterior cleaning companies.",
  icons: { icon: "/rewash-club-logo.png", shortcut: "/rewash-club-logo.png", apple: "/rewash-club-logo.png" },
  openGraph: {
    title: "ReWash Club",
    description: "Service plans, beautifully managed.",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "ReWash Club service-plan platform" }],
  },
  twitter: { card: "summary_large_image", title: "ReWash Club", description: "Service plans, beautifully managed.", images: ["/og.png"] },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><LegacyHostRedirect/>{children}</body></html>;
}
