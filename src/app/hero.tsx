"use client";

import { Button } from "@ui-sdk/react/button";
import Link from "next/link";
import type { ReactNode } from "react";

export function Hero({
  children,
  explore = false,
}: {
  children: ReactNode;
  explore?: boolean;
}) {
  return (
    <>
      {children}
      <div className="hero-copy">
        <h1>
          {explore ? "Explore" : "Bring people"}
          <br />
          <em>{explore ? "events" : "together."}</em>
        </h1>
        <p>
          {explore
            ? "Find a workshop, a shared meal or a night out. Search upcoming events from every store on Doorlist."
            : "From pottery classes to supper clubs, open a store to share your events and take bookings."}
        </p>
        <div className="shop-art" aria-hidden="true" />
      </div>
      <div className="hero-actions">
        <div className="hero-links">
          <CreateStore />
          <Link
            href={explore ? "#events" : "#soon"}
            className="font-medium text-sm"
          >
            {explore ? "Find events ↓" : "Browse events ↓"}
          </Link>
        </div>
      </div>
    </>
  );
}

function CreateStore() {
  return (
    <Button render={<Link href="/new" />} className="create-store">
      <span aria-hidden="true">+</span>Create a store
    </Button>
  );
}
