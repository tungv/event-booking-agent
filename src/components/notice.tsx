import Link from "next/link";
import type { ReactNode } from "react";
import { buttonStyles } from "@/components/button";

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
      <Link href="/" className={buttonStyles({ className: "mt-6" })}>
        See all stores
      </Link>
    </div>
  );
}
