import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: "https://rewashclub.com", changeFrequency: "weekly", priority: 1 },
    {
      url: "https://rewashclub.com/privacy",
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      url: "https://rewashclub.com/terms",
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      url: "https://rewashclub.com/legal/kidds-prowash/privacy",
      changeFrequency: "monthly",
      priority: 0.7,
    },
    {
      url: "https://rewashclub.com/legal/kidds-prowash/sms-terms",
      changeFrequency: "monthly",
      priority: 0.7,
    },
    {
      url: "https://rewashclub.com/legal/kidds-prowash/sms-opt-in",
      changeFrequency: "monthly",
      priority: 0.7,
    },
  ];
}
