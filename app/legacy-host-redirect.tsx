"use client";

import { useEffect } from "react";

export default function LegacyHostRedirect() {
  useEffect(() => {
    const host = window.location.hostname.toLowerCase();
    if (!host.endsWith(".chatgpt.site")) return;
    const destination = new URL(window.location.href);
    destination.protocol = "https:";
    destination.host = "app.rewashclub.com";
    window.location.replace(destination.toString());
  }, []);
  return null;
}
