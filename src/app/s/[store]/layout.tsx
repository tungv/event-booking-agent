import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { SiteHeader } from "@/components/site-header";
import { SupportChat } from "@/components/support-chat";
import { getStoreBySlug, listStores } from "@/data/stores";
import { getStoreContext } from "@/lib/session";
import { atLeastOne, placeholder } from "@/lib/static-params";

type Props = LayoutProps<"/s/[store]">;

// Known stores are prerendered. New ones get the app shell first, then their
// own prerendered page after the first visit.
export async function generateStaticParams() {
  return atLeastOne(
    (await listStores()).map(({ slug }) => ({ store: slug })),
    {
      store: placeholder,
    },
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const store = await getStoreBySlug((await params).store);
  if (!store) return {};
  return {
    title: { default: store.name, template: `%s · ${store.name}` },
    description: store.tagline,
  };
}

export default function StoreLayout({ children, params }: Props) {
  return (
    <>
      <SiteHeader>
        <Suspense fallback={<div className="skeleton mr-auto h-6 w-40" />}>
          <StoreNav params={params} />
        </Suspense>
      </SiteHeader>
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">{children}</main>
      <footer className="mx-auto max-w-5xl px-4 pb-24 text-sm text-soft sm:px-6">
        Hosted on{" "}
        <Link href="/" className="link">
          Doorlist
        </Link>
      </footer>
      <Suspense>
        <StoreChat params={params} />
      </Suspense>
    </>
  );
}

async function StoreNav({ params }: Pick<Props, "params">) {
  const { store: slug } = await params;
  const store = await getStoreBySlug(slug);
  if (!store) notFound();
  return (
    <>
      <Link
        href={`/s/${slug}`}
        className="mr-auto font-display text-xl font-bold tracking-tight"
      >
        {store.name}
      </Link>
      <nav aria-label="Store" className="flex gap-5 text-sm font-medium">
        <Link href={`/s/${slug}`} className="hover:text-curtain">
          Events
        </Link>
        <Link href={`/s/${slug}/bookings`} className="hover:text-curtain">
          My bookings
        </Link>
        <Suspense>
          <BackOfficeLink slug={slug} />
        </Suspense>
      </nav>
    </>
  );
}

async function BackOfficeLink({ slug }: { slug: string }) {
  const { membership } = await getStoreContext(slug);
  if (!membership || membership.role === "customer") return null;
  return (
    <Link href={`/s/${slug}/admin`} className="hover:text-curtain">
      Back office
    </Link>
  );
}

async function StoreChat({ params }: Pick<Props, "params">) {
  const { store: slug } = await params;
  const store = await getStoreBySlug(slug);
  return store && <SupportChat slug={slug} storeName={store.name} />;
}
