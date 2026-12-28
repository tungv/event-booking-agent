import { SignUp } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Suspense } from "react";
import { LegalLinks } from "@/components/legal";
import { SiteHeader } from "@/components/site-header";

export const metadata: Metadata = { title: "Create an account" };

export default function SignUpPage() {
  return (
    <>
      <SiteHeader />
      <main className="grid justify-items-center px-4 py-12">
        <Suspense>
          <SignUp />
        </Suspense>
      </main>
      <LegalLinks />
    </>
  );
}
