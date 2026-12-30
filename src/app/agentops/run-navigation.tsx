"use client";

import {
  HoverHighlight,
  HoverHighlightGroup,
  HoverHighlightTarget,
} from "@tungv/react-hover-highlight";
import "@tungv/react-hover-highlight/styles.css";
import {
  GridList,
  GridListAction,
  GridListBody,
  GridListContent,
} from "@tungv/ui-sdk-grid-list";
import styles from "./runs.module.css";

export {
  GridListCell,
  GridListRow,
  GridListRowHeader,
} from "@tungv/ui-sdk-grid-list";

import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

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

export function Fold({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return (
    <div className="mt-0.5">
      <GridListAction
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
        className="inline-flex min-h-6 items-center gap-1 text-xs text-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-curtain"
      >
        <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
        {label}
      </GridListAction>
      <div hidden={!expanded} id={id} className="mt-2 grid gap-3">
        {children}
      </div>
    </div>
  );
}

const CurrentRun = createContext<string | undefined>(undefined);
export function RunGroup({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  const active = use(CurrentRun) === id;
  return (
    <GridListBody
      data-run={id}
      aria-labelledby={`title-${id}`}
      data-current-run={active ? "" : undefined}
      className="mb-3 min-w-0 overflow-clip rounded-lg border border-line bg-card last:mb-0"
    >
      {children}
    </GridListBody>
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
  const list = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLOListElement>(null);
  const [active, setActive] = useState(0);
  // Keep the keyboard return point independent of the scroll waypoint.
  // A row in the next group can receive focus while both runs are visible.
  const [focusedRun, setFocusedRun] = useState<string>();
  const tabStop = focusedRun ?? items[active]?.id;
  const navigationHelp = useId();
  useEffect(() => {
    const root = list.current;
    const menu = nav.current;
    if (!root || !menu) return;
    const links = Array.from(menu.querySelectorAll("a"));
    const groups = Array.from(
      root.querySelectorAll<HTMLElement>('[role="rowgroup"]'),
    );
    const native =
      CSS.supports("scroll-target-group: auto") &&
      CSS.supports("selector(:target-current)");
    // Mirror the browser's waypoint for assistive technology. Older browsers
    // use the first group crossing the scroll padding.
    const update = () => {
      const current = native
        ? links.findIndex((link) => link.matches(":target-current"))
        : -1;
      if (current >= 0) {
        setActive(current);
        return;
      }
      const top =
        root.getBoundingClientRect().top +
        Math.min(root.clientHeight * 0.1, 48);
      const index = groups.findIndex(
        (group) => group.getBoundingClientRect().bottom > top,
      );
      const atEnd =
        root.scrollTop > 0 &&
        root.scrollTop + root.clientHeight >= root.scrollHeight - 1;
      setActive(atEnd ? items.length - 1 : Math.max(0, index));
    };
    let frame = 0;
    const schedule = () => {
      // The scroll event precedes style resolution for :target-current.
      // Read it after paint, coalescing continuous wheel and touch events.
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = 0;
          update();
        });
      });
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(root);
    for (const group of groups) observer.observe(group);
    root.addEventListener("scroll", schedule);
    root.addEventListener("scrollend", schedule);
    window.addEventListener("hashchange", schedule);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      root.removeEventListener("scroll", schedule);
      root.removeEventListener("scrollend", schedule);
      window.removeEventListener("hashchange", schedule);
    };
  }, [items.length]);
  useEffect(() => {
    const menu = nav.current;
    if (menu && !menu.contains(document.activeElement))
      menu.children[active]?.scrollIntoView({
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
        <span className="sr-only" id={navigationHelp}>
          Use Left and Right Arrow to choose a run. Enter jumps to its header.
          Tab resumes the last focused row in that run or starts at its header.
        </span>
        <HoverHighlightGroup className="min-w-0 overflow-x-auto overscroll-x-contain scroll-px-4 [--hover-highlight-ease:cubic-bezier(0.22,1,0.36,1)]">
          <HoverHighlight className="rounded-md bg-slate-200" />
          <ol
            ref={nav}
            onBlurCapture={() => setFocusedRun(undefined)}
            className={`${styles.waypoints} flex w-max gap-1.5`}
          >
            {items.map(({ id, label, failed }, i) => (
              <li key={id} className="shrink-0">
                <HoverHighlightTarget
                  render={
                    <a
                      href={`#run-${id}`}
                      aria-describedby={navigationHelp}
                      tabIndex={tabStop === id ? 0 : -1}
                      onFocus={() => setFocusedRun(id)}
                      onKeyDown={(event) => {
                        if (
                          event.altKey ||
                          event.ctrlKey ||
                          event.metaKey ||
                          event.shiftKey
                        )
                          return;
                        if (event.key === "Tab") {
                          // Let GridList restore the exact row or disclosure unless
                          // the user has moved to a different run in the navigation.
                          const saved =
                            list.current?.querySelector('[tabindex="0"]');
                          const header = document.getElementById(`run-${id}`);
                          if (
                            header &&
                            saved?.closest("[data-run]") !==
                              header.closest("[data-run]")
                          ) {
                            event.preventDefault();
                            header.focus();
                          }
                          return;
                        }
                        const next = (
                          {
                            ArrowLeft: i - 1,
                            ArrowRight: i + 1,
                            Home: 0,
                            End: items.length - 1,
                          } as Record<string, number>
                        )[event.key];
                        if (next === undefined) return;
                        event.preventDefault();
                        nav.current?.children[next]
                          ?.querySelector("a")
                          ?.focus();
                      }}
                      aria-current={active === i ? "location" : undefined}
                      data-hover-highlight={active === i ? "under" : undefined}
                      className={`flex min-h-7 items-center gap-1.5 rounded-md border px-2 py-1 font-medium hover:bg-slate-200 active:bg-slate-300 focus-visible:outline-2 focus-visible:outline-curtain focus-visible:-outline-offset-2 ${failed ? "border-rose-200 text-fault" : "border-line text-ink"}`}
                    >
                      <span className="sr-only">Run </span>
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
                  }
                />
              </li>
            ))}
          </ol>
        </HoverHighlightGroup>
      </nav>
      <div
        ref={list}
        onFocusCapture={(event) =>
          setFocusedRun(
            event.target.closest<HTMLElement>("[data-run]")?.dataset.run,
          )
        }
        onBlurCapture={() => setFocusedRun(undefined)}
        className={`${styles.viewport} min-h-0 flex-1 overflow-y-auto p-2.5 sm:p-3`}
      >
        <GridList
          className="[--gl-ring:var(--color-curtain)]"
          onAction={() => {
            const row = document.activeElement;
            row
              ?.querySelector<HTMLButtonElement>("button[aria-expanded]")
              ?.click();
          }}
        >
          <GridListContent
            aria-label="Session run details"
            // Leave enough room to bring even a short last run to the top.
            style={
              items.length > 1
                ? {
                    gridTemplateRows: `repeat(${items.length - 1},max-content) minmax(90cqh,auto)`,
                  }
                : undefined
            }
            className="items-start grid-cols-[5.5rem_minmax(0,1fr)_5rem] gap-x-3"
          >
            <CurrentRun value={items[active]?.id}>{children}</CurrentRun>
          </GridListContent>
        </GridList>
      </div>
    </>
  );
}
