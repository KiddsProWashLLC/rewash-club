import { TenantSmsOptIn } from "../../../tenant-legal";

const url = "https://fnanozxzisjryotyntwl.supabase.co";
const key = "sb_publishable_d06brsUtfhaIccp_ZsuPaQ_oPwrVbJg";

async function brand(slug: string) {
  const response = await fetch(`${url}/rest/v1/rpc/get_tenant_brand`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({ tenant_slug: slug }),
    cache: "no-store",
  });
  if (!response.ok) return null;
  const data = await response.json();
  return Array.isArray(data) ? data[0] || null : data;
}

export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <TenantSmsOptIn slug={slug} brand={await brand(slug)} />;
}
