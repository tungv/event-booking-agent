"use client";

import { Menu } from "@base-ui/react/menu";
import Link from "next/link";
import { twMerge } from "tailwind-merge";
import { panelStyles } from "@/components/styles";
import { Icon } from "./icon";
import { SidebarText, useSidebar } from "./sidebar";

type Store = { slug: string; name: string };

/** Says whose back office it is, and leads to the others they work in. */
export function StoreSwitcher({
  store,
  stores,
}: {
  store: Store;
  stores: Store[];
}) {
  const { close } = useSidebar();
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-stage-raised data-popup-open:bg-stage-raised">
        <Initial name={store.name} />
        <SidebarText className="mr-auto min-w-0">
          <span className="block truncate font-display text-[0.9375rem] leading-tight font-semibold">
            {store.name}
          </span>
          <span className="block text-xs text-stage-soft">Back office</span>
        </SidebarText>
        <Icon
          name="choose"
          className="size-4 text-stage-soft group-data-folded/layout:hidden"
        />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="start" sideOffset={6} className="outline-none">
          <Menu.Popup
            className={twMerge(
              panelStyles,
              "max-h-(--available-height) w-64 origin-(--transform-origin) overflow-y-auto p-1.5 shadow-xl outline-none transition-[scale,opacity] duration-100 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0 motion-reduce:transition-none",
            )}
          >
            <Menu.Group>
              <Menu.GroupLabel className="px-2.5 py-1.5 text-xs font-medium text-soft">
                Stores you work in
              </Menu.GroupLabel>
              {stores.map(({ slug, name }) => (
                <Menu.LinkItem
                  key={slug}
                  closeOnClick
                  className={itemStyle}
                  aria-current={slug === store.slug ? "true" : undefined}
                  render={<Link href={`/s/${slug}/admin`} onClick={close} />}
                >
                  <span className="mr-auto truncate">{name}</span>
                  {slug === store.slug && (
                    <Icon name="check" className="size-4 text-curtain" />
                  )}
                </Menu.LinkItem>
              ))}
            </Menu.Group>
            <Menu.Separator className="-mx-1.5 my-1.5 h-px bg-line" />
            <Menu.LinkItem
              closeOnClick
              className={itemStyle}
              render={<Link href="/new" onClick={close} />}
            >
              Open another store
            </Menu.LinkItem>
            <Menu.LinkItem
              closeOnClick
              className={itemStyle}
              render={<Link href="/" onClick={close} />}
            >
              Back to Doorlist
            </Menu.LinkItem>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

const itemStyle =
  "flex items-center gap-2 rounded-md px-2.5 py-2 text-sm outline-none data-highlighted:bg-curtain-wash data-highlighted:text-curtain";

function Initial({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="grid size-8 shrink-0 place-items-center rounded-md bg-curtain font-display font-bold text-white uppercase"
    >
      {[...name][0]}
    </span>
  );
}
