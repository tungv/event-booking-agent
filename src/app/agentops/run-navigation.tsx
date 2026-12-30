"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

export function CopyLink({ id }: { id: string }) {
  const [label, setLabel] = useState("Copy link");
  return (
    <button
      type="button"
      aria-live="polite"
      className="hover:underline"
      onClick={async () => {
        const link = new URL(`/agentops/${id}`, location.origin).href;
        try {
          await navigator.clipboard.writeText(link);
          setLabel("Copied");
          setTimeout(() => setLabel("Copy link"), 2000);
        } catch {
          window.prompt("Copy session link", link);
        }
      }}
    >
      {label}
    </button>
  );
}

type Item = { id: string; label: string; failed: boolean };
export function RunNavigation({
  items,
  children,
}: {
  items: Item[];
  children: ReactNode;
}) {
  const list = useRef<HTMLOListElement>(null);
  const nav = useRef<HTMLOListElement>(null);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const root = list.current;
    if (!root) return;
    function update() {
      if (!root) return;
      const nodes = Array.from(root.children);
      const target = nodes.findIndex((el) => `#${el.id}` === location.hash);
      const top = root.getBoundingClientRect().top;
      const visible = nodes.findIndex(
        (el) => el.getBoundingClientRect().bottom > top + 16,
      );
      if (
        target >= 0 &&
        nodes[target].getBoundingClientRect().top >= top - 1 &&
        nodes[target].getBoundingClientRect().top < top + root.clientHeight
      )
        setActive(target);
      else
        setActive(
          root.scrollTop > 0 &&
            root.scrollTop + root.clientHeight >= root.scrollHeight - 1
            ? nodes.length - 1
            : Math.max(0, visible),
        );
    }
    update();
    root.addEventListener("scroll", update);
    window.addEventListener("hashchange", update);
    return () => {
      root.removeEventListener("scroll", update);
      window.removeEventListener("hashchange", update);
    };
  }, []);
  useEffect(() => {
    nav.current?.children[active]?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [active]);
  return (
    <>
      <nav
        aria-label="Session runs"
        className="flex shrink-0 items-center gap-2 border-b border-line bg-card px-4 py-1.5 text-xs"
      >
        <span className="font-medium text-soft">Runs</span>
        <ol ref={nav} className="flex gap-1.5 overflow-x-auto">
          {items.map(({ id, label, failed }, i) => (
            <li key={id} className="shrink-0">
              <a
                href={`#run-${id}`}
                aria-current={active === i ? "location" : undefined}
                className={`flex items-center gap-1.5 rounded-md border px-2 py-1 hover:underline focus-visible:-outline-offset-2 aria-[current=location]:border-current aria-[current=location]:font-semibold ${failed ? "border-rose-200 bg-rose-50 text-fault" : "border-line text-ink hover:bg-paper"}`}
              >
                <span className="font-mono">
                  {String(i + 1).padStart(2, "0")}
                </span>
                {label}
                {failed && (
                  <span role="img" aria-label="Run contains an error">
                    !
                  </span>
                )}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <ol
        ref={list}
        className="grid min-h-0 auto-rows-max gap-2.5 overflow-y-auto scroll-pt-3 p-2.5 sm:p-3"
      >
        {children}
      </ol>
    </>
  );
}
