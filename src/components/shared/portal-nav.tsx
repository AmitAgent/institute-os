"use client";
import { ChevronDown, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { Theme } from "@/lib/db/schema/tenancy";
import { messages } from "@/lib/messages";
import { groupNav, isActive, type NavItem } from "@/lib/navigation";
import { NavIcon } from "./nav-icons";
import { PopMenu } from "./pop-menu";

const m = messages.shell;

function SideLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActive(item, pathname);
  return (
    <li>
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium",
          active ? "bg-brand text-on-brand" : "text-ink hover:bg-brand-soft",
        )}
      >
        <NavIcon slug={item.slug} href={item.href} />
        {item.label}
      </Link>
    </li>
  );
}

/** The whole menu as a column: the sidebar of the modern theme, and what Menu opens on a phone in both. */
function SideList({ items, pathname }: { items: NavItem[]; pathname: string }) {
  const groups = groupNav(items);
  if (!groups)
    return (
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => (
          <SideLink key={item.href} item={item} pathname={pathname} />
        ))}
      </ul>
    );
  return (
    <div className="flex flex-col gap-1">
      {groups.map((group, i) => {
        const here = group.items.some((item) => isActive(item, pathname));
        return (
          // A new key opens the group of the page just reached, and leaves the others as the person set them.
          <details key={`${group.key}${here}`} open={here || i < 3}>
            <summary className="no-marker flex min-h-11 cursor-pointer items-center justify-between rounded-control px-3 text-xs font-semibold tracking-wide text-ink-muted uppercase hover:bg-brand-soft [&>svg]:transition-transform [details[open]>&>svg]:rotate-180">
              {group.label}
              <ChevronDown aria-hidden className="size-4" />
            </summary>
            <ul className="flex flex-col gap-0.5 pb-2">
              {group.items.map((item) => (
                <SideLink key={item.href} item={item} pathname={pathname} />
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

const tab = (active: boolean) =>
  cn(
    "inline-flex min-h-11 items-center gap-1 border-b-4 px-3 text-sm whitespace-nowrap",
    active
      ? "border-brand font-semibold text-ink"
      : "border-transparent font-medium text-ink-muted hover:text-ink",
  );

/** The classic theme's tabs: one per entry, or one per group with its entries below it. */
function TopTabs({ items, pathname }: { items: NavItem[]; pathname: string }) {
  const groups = groupNav(items);
  return (
    <ul className="mx-auto flex max-w-7xl flex-wrap px-2">
      {groups
        ? groups.map((group) => (
            <li key={group.key}>
              <PopMenu
                className={tab(
                  group.items.some((item) => isActive(item, pathname)),
                )}
                summary={
                  <>
                    {group.label}
                    <ChevronDown aria-hidden className="size-4" />
                  </>
                }
              >
                <ul className="absolute top-full left-0 z-30 w-60 border border-line-strong bg-surface p-1 shadow-pop">
                  {group.items.map((item) => (
                    <SideLink key={item.href} item={item} pathname={pathname} />
                  ))}
                </ul>
              </PopMenu>
            </li>
          ))
        : items.map((item) => {
            const active = isActive(item, pathname);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={tab(active)}
                >
                  {item.label}
                </Link>
              </li>
            );
          })}
    </ul>
  );
}

/** The main menu from 1024 pixels up. Smaller screens have `PhoneNav`. */
export function DesktopNav({
  items,
  theme,
}: {
  items: NavItem[];
  theme: Theme;
}) {
  const pathname = usePathname();
  return theme === "classic" ? (
    <nav
      aria-label={messages.menuLabel}
      className="border-b border-line-strong bg-surface max-lg:hidden"
    >
      <TopTabs items={items} pathname={pathname} />
    </nav>
  ) : (
    // The panel is as tall as the page; the menu inside stays in view and scrolls by itself.
    <div className="w-64 shrink-0 border-r border-line bg-surface max-lg:hidden print:hidden">
      <nav
        aria-label={messages.menuLabel}
        className="sticky top-16 max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain p-3"
      >
        <SideList items={items} pathname={pathname} />
      </nav>
    </div>
  );
}

/** Four entries and Menu at the bottom of the screen; Menu opens the whole list in a dialog. */
export function PhoneNav({
  items,
  quick,
}: {
  items: NavItem[];
  /** The entries for this person's work (`quickNav`). */
  quick: NavItem[];
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const cell =
    "flex min-h-14 w-full flex-col items-center justify-center gap-0.5 px-1 text-xs font-medium";
  return (
    <>
      <nav
        aria-label={m.quickLabel}
        className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <ul className="grid auto-cols-fr grid-flow-col">
          {quick.map((item) => {
            const active = isActive(item, pathname);
            return (
              <li key={item.href} className="min-w-0">
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    cell,
                    active ? "font-semibold text-brand" : "text-ink-muted",
                  )}
                >
                  <NavIcon slug={item.slug} href={item.href} />
                  <span className="max-w-full truncate">{item.label}</span>
                </Link>
              </li>
            );
          })}
          {items.length > quick.length ? (
            <li className="min-w-0">
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={() => setOpen(true)}
                className={cn(cell, "text-ink-muted")}
              >
                <Menu aria-hidden className="size-5" />
                {m.menu}
              </button>
            </li>
          ) : null}
        </ul>
      </nav>
      {open ? (
        <dialog
          ref={dialog}
          aria-label={m.menu}
          onClose={() => setOpen(false)}
          className="m-0 ml-auto h-dvh max-h-none w-[min(20rem,88vw)] max-w-none overflow-y-auto bg-surface p-3 shadow-pop backdrop:bg-overlay"
        >
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={m.closeMenu}
            className="ml-auto flex size-11 items-center justify-center rounded-control hover:bg-sunken"
          >
            <X aria-hidden className="size-5" />
          </button>
          <SideList items={items} pathname={pathname} />
        </dialog>
      ) : null}
    </>
  );
}
