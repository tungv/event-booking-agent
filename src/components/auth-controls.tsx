"use client";

import { Show, UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { buttonStyles } from "@/components/button";

function SignInLink() {
  const pathname = usePathname();
  return (
    <Link
      className={buttonStyles({ small: true })}
      href={`/sign-in?redirect_url=${encodeURIComponent(pathname)}`}
    >
      Sign in
    </Link>
  );
}

export function AuthControls() {
  return (
    <div className="flex h-8 min-w-8 items-center">
      <Show when="signed-in">
        <UserButton />
      </Show>
      <Show when="signed-out">
        <Suspense>
          <SignInLink />
        </Suspense>
      </Show>
    </div>
  );
}
