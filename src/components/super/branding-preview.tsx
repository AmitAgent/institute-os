"use client";
import { SignInScreen } from "@/components/auth/sign-in-screen";
import { NavIcon } from "@/components/shared/nav-icons";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { StatTile } from "@/components/ui/stat-tile";
import { cn } from "@/lib/cn";
import type { Theme } from "@/lib/db/schema/tenancy";
import { messages } from "@/lib/messages";
import { formatPaise } from "@/modules/finance/money";
import { brandCssVars } from "@/modules/tenancy/theme";

const m = messages.superAdmin.branding;
const n = messages.nav;
/** Invented, to show how money looks. */
const SAMPLE_PAISE = { day: 12_500_000, receipt: 180_000 };
const MENU = [
  ["", n.dashboard],
  ["students", n.students],
  ["attendance", n.attendance],
  ["fees", n.fees],
] as const;

/**
 * The look being typed, before it is saved (Phase 93). It is drawn with the real tokens and parts, so it cannot promise
 * something the screens do not do. Example data only.
 */
export function BrandingPreview({
  name,
  brandName,
  tagline,
  welcomeLine,
  theme,
  colors,
  logoUrl,
  photoUrl,
}: {
  name: string;
  brandName: string;
  tagline: string;
  welcomeLine: string;
  theme: Theme;
  colors: { primaryColor: string; accentColor: string };
  logoUrl: string | null;
  photoUrl: string | null;
}) {
  const classic = theme === "classic";
  const logo = (size: string) =>
    logoUrl ? (
      // eslint-disable-next-line @next/next/no-img-element -- a local file not uploaded yet, or a guarded route
      <img src={logoUrl} alt="" className={`${size} shrink-0 object-contain`} />
    ) : null;
  const frame = "overflow-hidden rounded-card border border-line";
  const sample = (
    <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
      <p className="font-heading text-xl font-semibold">{n.dashboard}</p>
      <dl>
        <StatTile
          label={m.sample.tile}
          value={formatPaise(SAMPLE_PAISE.day)}
          note={m.sample.note}
        />
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface p-card shadow-card">
        <span>
          <span className="block font-medium">{m.sample.student}</span>
          <span lang="hi" className="block text-sm">
            {m.sample.name}
          </span>
          <span className="text-sm text-ink-muted">{m.sample.class}</span>
        </span>
        <Badge tone="success">{m.sample.paid}</Badge>
      </div>
      <span className={buttonClass("primary", "self-start")}>
        {m.sample.action}
      </span>
    </div>
  );
  return (
    <section
      aria-label={m.preview}
      className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-4 lg:self-start"
    >
      <h2 className="font-semibold">{m.preview}</h2>
      <p className="text-sm text-ink-muted">{m.previewNote}</p>
      <div
        data-theme={theme}
        style={brandCssVars(colors)}
        className="flex flex-col gap-3"
        inert
      >
        <p className="text-sm font-medium">{m.previews.staff}</p>
        <div className={frame}>
          <div
            className={cn(
              "flex items-center gap-3 px-3 py-2",
              classic
                ? "border-b-4 border-accent bg-brand text-on-brand"
                : "border-t-4 border-b border-t-brand border-b-line bg-surface",
            )}
          >
            {logo("size-10")}
            <span className="flex min-w-0 flex-col leading-tight">
              {brandName ? (
                <span className="text-xs font-medium">{brandName}</span>
              ) : null}
              <span className="font-heading font-semibold">{name}</span>
            </span>
          </div>
          <div className={cn("flex", classic && "flex-col")}>
            <ul
              className={cn(
                "flex shrink-0 bg-surface text-sm",
                classic
                  ? "flex-wrap border-b border-line-strong px-1"
                  : "w-40 flex-col gap-0.5 border-r border-line p-2 max-sm:w-14",
              )}
            >
              {MENU.map(([slug, label], i) => (
                <li
                  key={slug}
                  className={cn(
                    "flex min-h-11 items-center gap-2 px-3",
                    classic
                      ? cn(
                          "border-b-4",
                          i
                            ? "border-transparent text-ink-muted"
                            : "border-brand font-semibold",
                        )
                      : cn(
                          "rounded-control font-medium",
                          !i && "bg-brand text-on-brand",
                        ),
                  )}
                >
                  {classic ? null : <NavIcon slug={slug} href="/admin" />}
                  <span className={classic ? "" : "max-sm:sr-only"}>
                    {label}
                  </span>
                </li>
              ))}
            </ul>
            {sample}
          </div>
        </div>
        <p className="text-sm font-medium">{m.previews.signIn}</p>
        <SignInScreen
          name={name}
          tagline={tagline || null}
          welcomeLine={welcomeLine || null}
          logoUrl={logoUrl}
          photoUrl={photoUrl}
          compact
        >
          <div className="flex flex-col gap-3 py-5">
            <span className="min-h-11 rounded-control border border-line-strong px-3 py-2 text-ink-muted">
              {messages.auth.emailLabel}
            </span>
            <span className={buttonClass()}>{messages.auth.signInButton}</span>
          </div>
        </SignInScreen>
        <p className="text-sm font-medium">{m.previews.paper}</p>
        <div className="max-w-80 border border-line bg-surface font-[Noto_Sans_Variable,Noto_Sans_Devanagari_Variable] text-sm">
          <div className="h-1.5 bg-brand" />
          <div className="flex flex-col gap-3 p-4">
            <div className="flex items-center gap-2 border-b border-line pb-3">
              {logo("size-11")}
              <b>{name}</b>
            </div>
            <p className="text-center font-semibold">{m.sample.receipt}</p>
            <p className="flex justify-between gap-2">
              <span className="text-ink-muted">{m.sample.amount}</span>
              <b className="num">{formatPaise(SAMPLE_PAISE.receipt)}</b>
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
