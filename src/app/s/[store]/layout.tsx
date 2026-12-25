import type { Metadata } from "next";
import { getStoreBySlug, listStores } from "@/data/stores";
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

// What customers see is in (shop), and the back office in admin. They have
// nothing in common but the store.
export default function StoreLayout({ children }: Props) {
  return children;
}
