import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./ui-polish.css";
import "./workspace-settings.css";
import "./workspace-domain.css";
import "./platform-brand.css";
import "./logo-uploader.css";
import "./tenant-theme.css";
import "./onboarding-guide.css";
import "./template-settings.css";
import "./admin-consistency-fixes.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://rewashclub.com"),
  title: "ReWash Club | Service Plan Portal",
  description:
    "A premium service-plan operations and member portal for exterior cleaning companies.",
  robots: { index: true, follow: true },
  icons: {
    icon: "/rewash-club-logo.png",
    shortcut: "/rewash-club-logo.png",
    apple: "/rewash-club-logo.png",
  },
  openGraph: {
    title: "ReWash Club",
    description: "Service plans, beautifully managed.",
    images: [
      {
        url: "/og.png",
        width: 1200,
        height: 630,
        alt: "ReWash Club service-plan platform",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "ReWash Club",
    description: "Service plans, beautifully managed.",
    images: ["/og.png"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var h=location.hostname.toLowerCase();if(h.endsWith('.chatgpt.site')){var u=new URL(location.href);u.protocol='https:';u.host='app.rewashclub.com';location.replace(u.toString())}})();`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
