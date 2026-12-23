import Link from "next/link";
import type { ReactNode } from "react";

export function Notice({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-xl px-4 py-20 sm:px-6">
      <h1 className="font-display text-3xl font-bold tracking-tight">
        {title}
      </h1>
      <p className="mt-3 text-soft">{children}</p>
      <Link href="/" className="btn mt-6">
        See all stores
      </Link>
    </div>
  );
}
