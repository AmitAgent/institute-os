import { PublicHome } from "@/components/shared/public-home";
import { loadPublicSite } from "@/modules/public-site/current";
import { requireTenant } from "@/modules/tenancy/current";

export default async function Home() {
  const [tenant, site] = await Promise.all([requireTenant(), loadPublicSite()]);
  return <PublicHome tenant={tenant} site={site} />;
}
