"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const sections = [
  ["", "Overview"],
  ["/bookings", "Bookings"],
  ["/events", "Events"],
  ["/hosts", "Hosts"],
  ["/accounts", "Accounts"],
];

export function AdminNav({
  base,
  children,
}: {
  base: string;
  /** Links that not everyone gets. */
  children?: ReactNode;
}) {
  return (
    <nav
      aria-label="Back office"
      className="mb-8 flex gap-1 overflow-x-auto border-b border-line"
    >
      {sections.map(([path, label]) => (
        <AdminNavLink key={path} base={base} path={path} label={label} />
      ))}
      {children}
    </nav>
  );
}

export function AdminNavLink({
  base,
  path,
  label,
}: {
  base: string;
  path: string;
  label: string;
}) {
  const pathname = usePathname();
  const href = `${base}${path}`;
  const current = path ? pathname.startsWith(href) : pathname === href;
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className="border-b-2 border-transparent px-3 py-2 text-sm font-medium text-soft hover:text-ink aria-[current=page]:border-curtain aria-[current=page]:text-ink"
    >
      {label}
    </Link>
  );
}
