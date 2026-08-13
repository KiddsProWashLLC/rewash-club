import Home from "../../page";
export default async function CompanyPortal({params}:{params:Promise<{slug:string}>}){const{slug}=await params;return <Home tenantSlug={slug}/>}
