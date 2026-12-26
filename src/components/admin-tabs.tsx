"use client";

import { Tabs } from "@base-ui/react/tabs";
import type { ReactNode } from "react";

export function AdminTabs({
  label,
  panels,
  initial,
}: {
  label: string;
  panels: Record<string, ReactNode>;
  initial?: string;
}) {
  const names = Object.keys(panels).filter((name) => panels[name]);
  return (
    <Tabs.Root
      defaultValue={initial ?? names[0]}
      className="grid min-w-0 gap-6"
    >
      <Tabs.List
        aria-label={label}
        className="flex flex-wrap gap-x-5 border-b border-current/15"
      >
        {names.map((name) => (
          <Tabs.Tab
            key={name}
            value={name}
            className="cursor-pointer border-b-2 border-transparent py-3 text-sm font-semibold text-soft hover:text-curtain data-active:border-curtain data-active:text-curtain"
          >
            {name}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {names.map((name) => (
        <Tabs.Panel
          key={name}
          value={name}
          keepMounted
          className="min-w-0 max-w-3xl"
        >
          {panels[name]}
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}
