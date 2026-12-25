"use client";

import { SiteHeader } from "@/components/site-header";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-xl px-4 py-20 sm:px-6">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          This page didn’t load
        </h1>
        <p className="mt-3 text-soft">
          Something failed on our side. Trying again usually works.
        </p>
        <button type="button" onClick={reset} className="btn btn-primary mt-6">
          Try again
        </button>
      </main>
    </>
  );
}
