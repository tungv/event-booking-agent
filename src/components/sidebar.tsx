"use client";

import { Drawer } from "@base-ui/react/drawer";
import { Tooltip } from "@base-ui/react/tooltip";
import {
  createContext,
  type ReactElement,
  type ReactNode,
  use,
  useState,
  useSyncExternalStore,
} from "react";
import { twMerge } from "tailwind-merge";
import { buttonStyles } from "@/components/button";
import { stageStyles } from "@/components/styles";
import { Icon, type IconName } from "./icon";
import { InlineScript } from "./inline-script";
import { NavLink } from "./nav-link";

/**
 * A page with a sidebar, put together from Base UI's parts. On wide screens it
 * can be folded to a rail of icons, with a tooltip each. On narrow ones it's a
 * drawer behind a button.
 */
const SidebarContext = createContext({
  folded: false,
  /** Closes the drawer, if that's where it is. */
  close: () => {},
});

export const useSidebar = () => use(SidebarContext);

export function SidebarLayout({
  sidebar,
  title,
  account,
  children,
}: {
  sidebar: ReactNode;
  /** Where they are, for screens where the sidebar isn't there to say it. */
  title: ReactNode;
  account: ReactNode;
  children: ReactNode;
}) {
  const [folded, fold] = useFolded();
  const [open, setOpen] = useState(false);
  const foldLabel = folded ? "Unfold the sidebar" : "Fold the sidebar";
  return (
    // `isolate` keeps what floats on the page below Base UI's popups.
    <div
      className="group/layout isolate min-h-dvh lg:flex"
      data-folded={folded ? "" : undefined}
      suppressHydrationWarning
    >
      <InlineScript code={foldEarly} />
      <a
        href="#content"
        className={buttonStyles({
          className:
            "sr-only top-3 left-3 z-20 focus:not-sr-only focus:fixed focus:h-10 focus:px-4",
        })}
      >
        Skip to content
      </a>

      <aside
        className={twMerge(
          stageStyles,
          "sticky top-0 hidden h-dvh w-64 shrink-0 flex-col transition-[width] duration-200 group-data-folded/layout:w-17 motion-reduce:transition-none lg:flex",
        )}
      >
        <SidebarContext value={{ folded, close: () => {} }}>
          {sidebar}
          <div className="flex items-center justify-between gap-2 border-t border-stage-line px-5 py-3 group-data-folded/layout:flex-col group-data-folded/layout:px-3">
            {account}
            <Hint text={foldLabel} always>
              <button
                type="button"
                aria-label={foldLabel}
                onClick={() => fold(!folded)}
                className="grid size-9 place-items-center rounded-lg text-stage-soft hover:bg-stage-raised hover:text-white"
              >
                <Icon name="sidebar" />
              </button>
            </Hint>
          </div>
        </SidebarContext>
      </aside>

      <Drawer.Root open={open} onOpenChange={setOpen} swipeDirection="left">
        <header
          className={twMerge(
            stageStyles,
            "sticky top-0 z-10 flex h-14 items-center gap-2 pr-4 pl-2 lg:hidden",
          )}
        >
          <Drawer.Trigger
            aria-label="Menu"
            className="grid size-10 place-items-center rounded-lg hover:bg-stage-raised"
          >
            <Icon name="menu" />
          </Drawer.Trigger>
          <div className="mr-auto min-w-0 truncate font-display text-lg font-semibold">
            {title}
          </div>
          {account}
        </header>
        <Drawer.Portal>
          <Drawer.Backdrop className="fixed inset-0 bg-ink opacity-[calc(0.45*(1-var(--drawer-swipe-progress)))] transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0 data-swiping:duration-0 motion-reduce:transition-none supports-[-webkit-touch-callout:none]:absolute supports-[-webkit-touch-callout:none]:min-h-dvh" />
          <Drawer.Viewport className="fixed inset-0 flex">
            {/* The shadow is for swiping it further than it can go. */}
            <Drawer.Popup
              className={twMerge(
                stageStyles,
                "flex h-full w-72 max-w-[85vw] transform-[translateX(var(--drawer-swipe-movement-x))] flex-col shadow-[-3rem_0_var(--color-stage)] outline-none transition-transform duration-300 ease-out data-ending-style:transform-[translateX(-100%)] data-starting-style:transform-[translateX(-100%)] data-swiping:duration-0 data-swiping:select-none motion-reduce:transition-none",
              )}
            >
              <Drawer.Content className="flex min-h-0 flex-1 flex-col">
                <Drawer.Title className="sr-only">Menu</Drawer.Title>
                <SidebarContext
                  value={{ folded: false, close: () => setOpen(false) }}
                >
                  {sidebar}
                </SidebarContext>
                <Drawer.Close className="m-3 flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium text-stage-soft hover:bg-stage-raised hover:text-white">
                  <Icon name="close" />
                  Close menu
                </Drawer.Close>
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>

      <main id="content" className="min-w-0 flex-1">
        <div className="mx-auto max-w-6xl px-4 pt-8 pb-24 sm:px-8 lg:pt-10">
          {children}
        </div>
      </main>
    </div>
  );
}

export function SidebarNav({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <nav aria-label={label} className={`p-3 ${className}`}>
      <ul className="grid gap-1">{children}</ul>
    </nav>
  );
}

export function SidebarItem({
  icon,
  href,
  within,
  badge,
  children,
}: {
  icon: IconName;
  href: string;
  within?: string | null;
  /** Something small about it, which is on the icon when it's folded. */
  badge?: ReactNode;
  children: string;
}) {
  const { close } = useSidebar();
  return (
    <li>
      <Hint text={children}>
        <NavLink
          href={href}
          within={within}
          onClick={close}
          className="relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium text-stage-soft hover:bg-stage-raised hover:text-white aria-[current=page]:bg-paper aria-[current=page]:text-ink"
        >
          <Icon name={icon} />
          <SidebarText className="mr-auto truncate">{children}</SidebarText>
          {badge}
        </NavLink>
      </Hint>
    </li>
  );
}

/** What there's no room for when it's folded. Still there for screen readers. */
export function SidebarText({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={`${className} group-data-folded/layout:sr-only`}>
      {children}
    </span>
  );
}

/** Names what only shows an icon. */
function Hint({
  text,
  always = false,
  children,
}: {
  text: string;
  always?: boolean;
  children: ReactElement;
}) {
  const { folded } = useSidebar();
  return (
    <Tooltip.Root disabled={!folded && !always}>
      <Tooltip.Trigger delay={150} render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner side="right" sideOffset={12}>
          <Tooltip.Popup className="rounded-md bg-ink px-2.5 py-1.5 text-[0.8125rem] font-medium text-white shadow-lg transition-opacity duration-100 data-ending-style:opacity-0 data-instant:transition-none data-starting-style:opacity-0">
            {text}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

// ---------------------------------------------------------------------------
// Whether it's folded, which this browser remembers.

const key = "sidebar";
let folded: boolean | undefined;
const listeners = new Set<() => void>();

// The server doesn't know, so what it sends is never folded.
const foldEarly = `try{if(localStorage.getItem("${key}")==="folded")document.currentScript.parentElement.dataset.folded=""}catch{}`;

function isFolded() {
  if (folded === undefined) {
    try {
      folded = localStorage.getItem(key) === "folded";
    } catch {
      folded = false; // They don't let sites store anything.
    }
  }
  return folded;
}

function fold(next: boolean) {
  folded = next;
  try {
    localStorage.setItem(key, next ? "folded" : "open");
  } catch {}
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function useFolded() {
  return [
    useSyncExternalStore(subscribe, isFolded, () => false),
    fold,
  ] as const;
}
