import type { ReactNode } from "react";

/**
 * The sign-in page's card: the institute on one side, the form on the other. Data only, so the super admin's preview
 * shows exactly this. Without a photo the institute's colour fills its side.
 */
export function SignInScreen({
  name,
  tagline,
  welcomeLine,
  logoUrl,
  photoUrl,
  compact = false,
  children,
}: {
  name: string;
  tagline: string | null;
  welcomeLine: string | null;
  logoUrl: string | null;
  photoUrl: string | null;
  /** One column whatever the screen's width: the preview is narrow on a wide screen. */
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`mx-auto grid w-full max-w-4xl overflow-hidden rounded-card border border-line bg-surface shadow-card ${compact ? "" : "md:my-6 md:grid-cols-2"}`}
    >
      <div className="on-brand flex flex-col bg-brand text-on-brand">
        {photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- our own small JPEG, or a file not uploaded yet
          <img
            src={photoUrl}
            alt=""
            className={`h-40 w-full object-cover ${compact ? "" : "md:h-auto md:min-h-64 md:flex-1"}`}
          />
        ) : null}
        <div
          className={`flex flex-col items-start justify-center gap-3 p-6 ${photoUrl || compact ? "" : "md:flex-1"}`}
        >
          {logoUrl && !photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- see above
            <img
              src={logoUrl}
              alt=""
              className={`size-16 object-contain ${compact ? "" : "md:size-28"}`}
            />
          ) : null}
          <p className="text-wrap-name font-heading text-xl font-semibold">
            {name}
          </p>
          {(welcomeLine ?? tagline) ? (
            <p className="text-wrap-name">{welcomeLine ?? tagline}</p>
          ) : null}
        </div>
      </div>
      <div className="px-6">{children}</div>
    </div>
  );
}
