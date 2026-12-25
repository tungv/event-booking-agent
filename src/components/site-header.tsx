import Link from "next/link";
import type { ReactNode } from "react";
import { AuthControls } from "./auth-controls";
import { NavLink } from "./nav-link";

/** On every page that isn't in a back office. */
export function SiteHeader({
  children,
}: {
  /** A bar of its own, for the part of the site they're in. */
  children?: ReactNode;
}) {
  return (
    <header className="border-b border-line bg-card">
      <div className="mx-auto flex h-14 max-w-5xl items-center gap-x-5 px-4 sm:gap-x-8 sm:px-6">
        <Link
          href="/"
          className="font-display text-xl font-bold tracking-tight"
        >
          Doorlist
        </Link>
        <nav
          aria-label="Doorlist"
          className="mr-auto flex gap-4 text-sm font-medium sm:gap-6"
        >
          <NavLink href="/explore" className={linkStyle}>
            Explore
          </NavLink>
          <Link href="/#stores" className={linkStyle}>
            Stores
          </Link>
        </nav>
        <AuthControls />
      </div>
      {children}
    </header>
  );
}

const linkStyle =
  "py-2 text-soft hover:text-ink aria-[current=page]:text-curtain";
