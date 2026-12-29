import Link from "next/link";
import type { ReactNode } from "react";
import { AuthControls } from "./auth-controls";
import { NavLink } from "./nav-link";

/** On every page that isn't in a back office. */
export function SiteHeader({
  children,
  landing,
}: {
  /** A bar of its own, for the part of the site they're in. */
  children?: ReactNode;
  landing?: boolean;
}) {
  return (
    <header
      className={
        landing ? "sticky top-0 z-21 bg-sand" : "border-b border-line bg-card"
      }
    >
      <div
        className={`mx-auto flex h-14 max-w-5xl items-center px-4 sm:px-6 ${landing ? "gap-x-3 min-[761px]:gap-x-8" : "gap-x-5 sm:gap-x-8"}`}
      >
        <Link
          href="/"
          className={
            landing
              ? "font-display font-bold text-[2rem] tracking-[-0.045em] max-[761px]:text-[1.4rem]"
              : "font-display text-xl font-bold tracking-tight"
          }
        >
          Doorlist
        </Link>
        <nav
          aria-label="Doorlist"
          className={`${landing ? "max-[381px]:gap-2" : ""} mr-auto flex gap-4 text-sm font-medium sm:gap-6`}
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
