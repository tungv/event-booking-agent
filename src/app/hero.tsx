"use client";

import { Button } from "@ui-sdk/react/button";
import Link from "next/link";
import type { ReactNode } from "react";
import { twJoin } from "tailwind-merge";

const fade =
  "scrolling:animate-hero-fade scrolling:[animation-timeline:scroll(root)] scrolling:[animation-range:0px_280px]";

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
      <div className="relative mx-auto mt-6 max-w-5xl rounded-t-[2rem] bg-sand pt-12 pr-[min(46vw,29rem)] pl-[min(5vw,3rem)] max-[761px]:mt-4 max-[761px]:px-[6%] max-[761px]:pt-8">
        <h1
          className={`${fade} relative font-editorial text-[clamp(3rem,7.3vw,4.9rem)] leading-[0.99] tracking-[-0.045em]`}
        >
          {explore ? "Explore" : "Bring people"}
          <br />
          <em className="text-curtain">{explore ? "events" : "together."}</em>
        </h1>
        <p
          className={`${fade} relative mt-[1.4rem] max-w-[36ch] pb-6 leading-[1.65] text-[#63493d] max-[761px]:my-4 max-[761px]:pb-0`}
        >
          {explore
            ? "Find a workshop, a shared meal or a night out. Search upcoming events from every store on Doorlist."
            : "From pottery classes to supper clubs, open a store to share your events and take bookings."}
        </p>
        <div
          className={`${fade} absolute inset-[1rem_3%_-2rem_54%] bg-[url('/gather.svg')] bg-contain bg-center bg-no-repeat max-[761px]:static max-[761px]:m-auto max-[761px]:h-[min(42vw,190px)] scrolling:max-[761px]:[animation-range:180px_400px]`}
          aria-hidden="true"
        />
      </div>
      <div
        className={twJoin(
          "@container sticky top-14 z-20 mx-auto max-w-5xl bg-sand px-[min(5vw,3rem)] after:pointer-events-none after:absolute",
          "after:inset-x-0 after:top-full after:h-8 after:rounded-b-[2rem] after:bg-sand scrolling:after:animate-hero-fade",
          "scrolling:after:[animation-timeline:scroll(root)] scrolling:after:[animation-range:0px_160px]",
          "scrolling:min-[761px]:pointer-events-none scrolling:min-[761px]:top-0 scrolling:min-[761px]:z-22",
          "scrolling:min-[761px]:bg-transparent scrolling:min-[761px]:before:absolute scrolling:min-[761px]:before:inset-0",
          "scrolling:min-[761px]:before:-z-1 scrolling:min-[761px]:before:bg-sand scrolling:min-[761px]:before:animate-hero-fade",
          "scrolling:min-[761px]:before:[animation-timeline:scroll(root)] scrolling:min-[761px]:before:[animation-range:280px_340px]",
        )}
      >
        <div
          className={twJoin(
            "flex h-14 w-max items-center gap-4 max-[761px]:m-auto max-[761px]:gap-[0.6rem] max-[381px]:gap-[0.4rem]",
            "scrolling:animate-hero-dock scrolling:[animation-timeline:scroll(root)] scrolling:[animation-range:0px_300px]",
            "scrolling:max-[761px]:[animation-range:180px_390px] scrolling:min-[761px]:pointer-events-auto",
            "scrolling:min-[761px]:[--dock-x:calc(100cqw_-_100%_-_5rem)]",
          )}
        >
          <CreateStore />
          <Link
            href={explore ? "#events" : "#soon"}
            className="font-medium text-sm max-[381px]:text-[0.78rem]"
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
    <Button
      render={<Link href="/new" />}
      className="flex h-12 w-44 items-center justify-center gap-2 rounded-[2rem] border-0 bg-curtain font-semibold text-white hover:bg-[#762719] max-[761px]:w-auto max-[761px]:px-[0.8rem] max-[761px]:text-sm max-[381px]:px-2 max-[381px]:text-[0.78rem]"
    >
      <span className="text-[1.4rem] font-normal" aria-hidden="true">
        +
      </span>
      Create a store
    </Button>
  );
}
