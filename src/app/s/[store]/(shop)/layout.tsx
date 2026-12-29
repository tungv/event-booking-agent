import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { buttonStyles } from "@/components/button";
import { NavLink } from "@/components/nav-link";
import { SiteHeader } from "@/components/site-header";
import { skeletonStyles } from "@/components/styles";
import { SupportChat } from "@/components/support-chat";
import { getStoreBySlug } from "@/data/stores";
import { getStoreContext } from "@/lib/session";

type Props = LayoutProps<"/s/[store]">;

export default function ShopLayout({ children, params }: Props) {
  return (
    <>
      <SiteHeader>
        <div className="border-t border-line">
          <div className="mx-auto flex min-h-14 max-w-5xl flex-wrap items-center gap-x-8 px-4 sm:px-6">
            <Suspense
              fallback={<div className={twMerge(skeletonStyles, "h-6 w-40")} />}
            >
              <StoreBar params={params} />
            </Suspense>
          </div>
        </div>
      </SiteHeader>
      <main className="mx-auto max-w-5xl px-4 pt-10 pb-24 sm:px-6">
        {children}
      </main>
      <Suspense>
        <StoreChat params={params} />
      </Suspense>
    </>
  );
}

async function StoreBar({ params }: Pick<Props, "params">) {
  const { store: slug } = await params;
  const store = await getStoreBySlug(slug);
  if (!store) notFound();
  const home = `/s/${slug}`;
  return (
    <>
      <Link
        href={home}
        className="mr-auto py-2.5 font-display text-lg font-semibold sm:mr-0"
      >
        {store.name}
      </Link>
      <nav
        aria-label={store.name}
        className="order-last flex basis-full gap-6 text-sm font-medium sm:order-none sm:mr-auto sm:basis-auto"
      >
        <NavLink href={home} within={`${home}/events`} className={tabStyle}>
          Events
        </NavLink>
        <NavLink href={`${home}/bookings`} className={tabStyle}>
          My bookings
        </NavLink>
      </nav>
      <Suspense>
        <BackOfficeLink slug={slug} />
      </Suspense>
    </>
  );
}

const tabStyle =
  "-mb-px flex h-11 items-center border-b-2 border-transparent text-soft hover:text-ink aria-[current=page]:border-curtain aria-[current=page]:text-ink sm:h-14";

async function BackOfficeLink({ slug }: { slug: string }) {
  const { membership } = await getStoreContext(slug);
  if (!membership || membership.role === "customer") return null;
  return (
    <Link href={`/s/${slug}/admin`} className={buttonStyles({ small: true })}>
      Back office
    </Link>
  );
}

async function StoreChat({ params }: Pick<Props, "params">) {
  const { store: slug } = await params;
  const store = await getStoreBySlug(slug);
  return store && <SupportChat slug={slug} storeName={store.name} />;
}
