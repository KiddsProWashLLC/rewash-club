import type { Metadata } from "next";
import "./globals.css";
import "./ui-polish.css";
import "./workspace-settings.css";
import "./platform-brand.css";
import "./logo-uploader.css";
import "./tenant-theme.css";
import "./onboarding-guide.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://care.kiddsprowash.com"),
  title: "Kidd’s ProWash CARE | Member Home",
  description: "Your premium exterior home maintenance membership dashboard.",
  icons: { icon: "/kidds-prowash-logo.png", shortcut: "/kidds-prowash-logo.png", apple: "/kidds-prowash-logo.png" },
  openGraph: {
    title: "Kidd’s ProWash CARE",
    description: "Your home, taken care of.",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "Kidd’s ProWash CARE member dashboard" }],
  },
  twitter: { card: "summary_large_image", title: "Kidd’s ProWash CARE", description: "Your home, taken care of.", images: ["/og.png"] },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
