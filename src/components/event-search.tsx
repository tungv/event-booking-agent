import Form from "next/form";
import type { ReactNode } from "react";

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
    <Form action="/explore" role="search" className="flex max-w-xl gap-2">
      <input
        // The address can change without this, so it has to start over.
        key={query}
        type="search"
        name="q"
        defaultValue={query}
        aria-label="Search events"
        placeholder="Pottery, dinner, a host’s name…"
        maxLength={200}
        className="field"
      />
      {children}
      <button type="submit" className="btn btn-primary h-auto">
        Search
      </button>
    </Form>
  );
}
