import { PublicHome } from "@/components/shared/public-home";
import {
  loadPublicAnnouncements,
  loadPublicSite,
} from "@/modules/public-site/current";
import { requireTenant } from "@/modules/tenancy/current";

export default async function Home() {
  const [tenant, site, announcements] = await Promise.all([
    requireTenant(),
    loadPublicSite(),
    loadPublicAnnouncements(),
  ]);
  return (
    <PublicHome tenant={tenant} site={site} announcements={announcements} />
  );
}
