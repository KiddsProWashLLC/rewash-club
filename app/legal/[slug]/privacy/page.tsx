import TenantLegal from "../../../tenant-legal";
export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <TenantLegal slug={slug} type="privacy" />;
}
