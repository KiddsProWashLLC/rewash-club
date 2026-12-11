import { TenantSmsOptIn } from "../../../tenant-legal";

const url = "https://fnanozxzisjryotyntwl.supabase.co";
const key = "sb_publishable_d06brsUtfhaIccp_ZsuPaQ_oPwrVbJg";

async function brandOnce(slug: string) {
  // A legal page must never fail to render (carriers review these pages), so a
  // lookup error falls back to the "company not found" page instead of a 500.
  try {
    const response = await fetch(`${url}/rest/v1/rpc/get_tenant_brand`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({ tenant_slug: slug }),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const data = await response.json();
    return Array.isArray(data) ? data[0] || null : data;
  } catch {
    return null;
  }
}

/** Carriers review these pages, so one failed lookup gets a second try. */
async function brand(slug: string) {
  return (await brandOnce(slug)) || (await brandOnce(slug));
}
export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <TenantSmsOptIn slug={slug} brand={await brand(slug)} />;
}
