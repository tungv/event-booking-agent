"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ComponentProps, Suspense } from "react";

type Props = Omit<ComponentProps<typeof Link>, "href"> & {
  href: string;
  /** Where it's the current one too, besides its own page. Usually below it. */
  within?: string | null;
};

/** A link that says whether you're there, with `aria-current`. */
export function NavLink(props: Props) {
  const { within: _, ...link } = props;
  return (
    // On some pages the path isn't known until they're requested. This keeps
    // the link in what's prerendered of them.
    <Suspense fallback={<Link {...link} />}>
      <CurrentLink {...props} />
    </Suspense>
  );
}

function CurrentLink({ within, ...link }: Props) {
  const pathname = usePathname();
  const below = within === undefined ? link.href : within;
  const current =
    pathname === link.href ||
    (below !== null && pathname.startsWith(`${below}/`));
  return <Link {...link} aria-current={current ? "page" : undefined} />;
}
