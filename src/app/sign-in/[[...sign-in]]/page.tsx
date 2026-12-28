import { SignIn } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Suspense } from "react";
import { LegalLinks } from "@/components/legal";
import { SiteHeader } from "@/components/site-header";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <>
      <SiteHeader />
      <main className="grid justify-items-center px-4 py-12">
        <Suspense>
          <SignIn />
        </Suspense>
      </main>
      <LegalLinks />
    </>
  );
}
