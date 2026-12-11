import type { Metadata, Viewport } from "next";
import "./theme/tokens.css";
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
import "./theme/native-app.css";
import "./theme/rewash-brand.css";
import NativeAppBridge from "./native-app-bridge";

export const metadata: Metadata = {
  metadataBase: new URL("https://rewashclub.com"),
  title: "ReWash Club | Service Plan Portal",
  description:
    "A premium service-plan operations and member portal for exterior cleaning companies.",
  robots: { index: true, follow: true },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    shortcut: "/icons/icon-192.png",
    apple: "/icons/apple-touch-icon.png",
  },
  // Add to Home Screen opens full screen, like an app, with no Safari bars.
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "ReWash",
    statusBarStyle: "default",
  },
  formatDetection: { telephone: false },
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
  // vinext ignores viewportFit, so it rides along in width. Without
  // viewport-fit=cover iPhones report no safe areas, and the tab bar and
  // home-screen app can't clear the notch and home bar.
  width: "device-width, viewport-fit=cover",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap"
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var h=location.hostname.toLowerCase();if(h.endsWith('.chatgpt.site')){var u=new URL(location.href);u.protocol='https:';u.host='app.rewashclub.com';location.replace(u.toString())}})();`,
          }}
        />
      </head>
      <body>
        {children}
        <NativeAppBridge />
      </body>
    </html>
  );
}
