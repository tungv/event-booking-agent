import Form from "next/form";
import type { ReactNode } from "react";
import { twMerge } from "tailwind-merge";
import { PrimaryButton } from "@/components/button";
import { fieldStyles } from "@/components/styles";

/** Searches the events of all stores. Works without JavaScript too. */
export function EventSearch({
  query = "",
  children,
}: {
  query?: string;
  /** Hidden inputs, for what else should stay in the address. */
  children?: ReactNode;
}) {
  return (
    <Form action="/explore" role="search" className="flex gap-2">
      <input
        // The address can change without this, so it has to start over.
        key={query}
        type="search"
        name="q"
        defaultValue={query}
        aria-label="Search events"
        placeholder="Pottery, dinner, a host’s name…"
        maxLength={200}
        className={twMerge(fieldStyles, "rounded-3xl px-5")}
      />
      {children}
      <PrimaryButton type="submit" className="h-auto rounded-3xl px-5">
        Search
      </PrimaryButton>
    </Form>
  );
}
