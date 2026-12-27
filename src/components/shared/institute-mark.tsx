import Image from "next/image";
import Link from "next/link";
import { cn } from "@/lib/cn";
import type { TenantConfig } from "@/modules/tenancy";

/** The institute's logo and name, linking to its first page. */
export function InstituteMark({
  tenant,
  className,
}: {
  tenant: TenantConfig;
  className?: string;
}) {
  const { branding } = tenant;
  return (
    <Link
      href="/"
      className={cn("flex min-h-11 items-center gap-3", className)}
    >
      {branding.logoPath ? (
        <Image
          src={branding.logoPath}
          alt=""
          width={48}
          height={48}
          unoptimized
          className="size-11 shrink-0 object-contain"
        />
      ) : null}
      <span className="flex min-w-0 flex-col leading-tight">
        {branding.brandName ? (
          <span className="hidden truncate text-xs font-medium sm:block">
            {branding.brandName}
          </span>
        ) : null}
        <span className="line-clamp-2 font-heading text-sm font-semibold sm:text-base">
          {tenant.name}
        </span>
      </span>
    </Link>
  );
}
