import { PublicHome } from "@/components/shared/public-home";
import {
  loadPublicAnnouncements,
  loadPublicPhotos,
  loadPublicSite,
} from "@/modules/public-site/current";
import { requireTenant } from "@/modules/tenancy/current";

export default async function Home() {
  const [tenant, site, announcements, photos] = await Promise.all([
    requireTenant(),
    loadPublicSite(),
    loadPublicAnnouncements(),
    loadPublicPhotos(),
  ]);
  return (
    <PublicHome
      tenant={tenant}
      site={site}
      announcements={announcements}
      photos={photos}
    />
  );
}
