import Link from "next/link";
import type { ReactNode } from "react";
import { AuthControls } from "./auth-controls";

export function SiteHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="border-b border-line bg-card">
      <div className="mx-auto flex min-h-16 max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
        {children ?? (
          <Link
            href="/"
            className="mr-auto font-display text-xl font-bold tracking-tight"
          >
            Doorlist
          </Link>
        )}
        <AuthControls />
      </div>
    </header>
  );
}
