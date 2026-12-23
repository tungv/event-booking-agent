"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const sections = [
  ["", "Overview"],
  ["/bookings", "Bookings"],
  ["/events", "Events"],
  ["/hosts", "Hosts"],
  ["/accounts", "Accounts"],
];

export function AdminNav({ base }: { base: string }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Back office"
      className="mb-8 flex gap-1 overflow-x-auto border-b border-line"
    >
      {sections.map(([path, label]) => {
        const href = `${base}${path}`;
        const current = path ? pathname.startsWith(href) : pathname === href;
        return (
          <Link
            key={path}
            href={href}
            aria-current={current ? "page" : undefined}
            className="border-b-2 border-transparent px-3 py-2 text-sm font-medium text-soft hover:text-ink aria-[current=page]:border-curtain aria-[current=page]:text-ink"
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
