"use client";

import { Button } from "@ui-sdk/react/button";
import Link from "next/link";
import { type ReactNode, useLayoutEffect, useRef } from "react";

export function Hero({
  children,
  explore = false,
}: {
  children: ReactNode;
  explore?: boolean;
}) {
  const shell = useRef<HTMLDivElement>(null);
  const space = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = shell.current;
    if (!root) return;
    const panel = root.querySelector<HTMLElement>(".gather");
    const row = root.querySelector<HTMLElement>(".hero-actions");
    const spacer = space.current;
    if (!spacer || !panel || !row) return;
    const hero = panel;
    const actions = row;
    const gap = spacer;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const native = matchMedia("(max-width: 760px), (pointer: coarse)");
    let distance = 0;
    let frame = 0;
    function paint() {
      frame = 0;
      const fraction = Math.min(1, Math.max(0, window.scrollY / distance));
      const progress = motion.matches ? Number(fraction === 1) : fraction;
      hero.style.setProperty("--progress", String(progress));
      hero.style.setProperty("--collapse", `${fraction * distance}px`);
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(paint);
    }
    function measure() {
      distance = Math.max(1, hero.offsetHeight);
      gap.style.height = `${hero.offsetHeight}px`;
      const x = hero.offsetWidth - actions.offsetWidth - 128;
      hero.style.setProperty("--dx", `${x - actions.offsetLeft}px`);
      hero.style.setProperty(
        "--dy",
        `${-(56 + actions.offsetHeight) / 2 - actions.offsetTop}px`,
      );
      schedule();
    }
    const observer = new ResizeObserver(measure);
    const configure = () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      frame = 0;
      window.removeEventListener("scroll", schedule);
      motion.removeEventListener("change", schedule);
      if (native.matches) {
        delete root.dataset.ready;
        gap.style.height = "";
        for (const name of ["--progress", "--collapse", "--dx", "--dy"]) {
          hero.style.removeProperty(name);
        }
        return;
      }
      observer.observe(hero);
      observer.observe(actions);
      measure();
      root.dataset.ready = "";
      window.addEventListener("scroll", schedule, { passive: true });
      motion.addEventListener("change", schedule);
    };
    configure();
    native.addEventListener("change", configure);
    return () => {
      native.removeEventListener("change", configure);
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      motion.removeEventListener("change", schedule);
    };
  }, []);
  return (
    <>
      <div ref={shell} className="masthead">
        {children}
        <div className="gather">
          <div>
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
            </div>
            <div className="hero-actions">
              <CreateStore />
              <Link
                href={explore ? "#events" : "#soon"}
                className="font-medium text-sm"
              >
                {explore ? "Find events ↓" : "Browse events ↓"}
              </Link>
            </div>
          </div>
          <div className="shop-art" aria-hidden="true" />
        </div>
      </div>
      <div ref={space} aria-hidden="true" />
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
