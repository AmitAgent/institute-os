import { PublicHome } from "@/components/shared/public-home";
import { requireTenant } from "@/modules/tenancy/current";

export default async function Home() {
  return <PublicHome tenant={await requireTenant()} />;
}
