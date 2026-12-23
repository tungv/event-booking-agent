import Link from "next/link";
import { Suspense } from "react";
import { SiteHeader } from "@/components/site-header";
import { listStores, listStoresOf } from "@/data/stores";
import { getUserId } from "@/lib/session";

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto grid max-w-5xl gap-12 px-4 py-12 sm:px-6 sm:py-16">
        <div className="max-w-2xl">
          <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
            Pick a store. See what’s on.
          </h1>
          <p className="mt-4 text-lg text-soft">
            Every store runs its own events here. Book your seats, move them if
            your plans change, or ask the store’s assistant to do it for you.
          </p>
        </div>

        <Suspense>
          <YourStores />
        </Suspense>

        <section aria-labelledby="stores">
          <h2 id="stores" className="font-display text-2xl font-semibold">
            Stores
          </h2>
          <Stores />
        </section>

        <section className="panel flex flex-wrap items-center justify-between gap-4 p-6">
          <div>
            <h2 className="font-display text-xl font-semibold">
              Run events of your own?
            </h2>
            <p className="mt-1 text-soft">
              Open a store and publish your first event in a few minutes.
            </p>
          </div>
          <Link href="/new" className="btn btn-primary">
            Open a store
          </Link>
        </section>
      </main>
    </>
  );
}

async function Stores() {
  const stores = await listStores();
  if (stores.length === 0) {
    return <p className="mt-4 text-soft">No stores yet. Open the first one.</p>;
  }
  return (
    <ul className="mt-4 grid gap-4 sm:grid-cols-2">
      {stores.map((store) => (
        <li key={store.id}>
          <Link
            href={`/s/${store.slug}`}
            className="panel block h-full p-5 hover:border-curtain"
          >
            <span className="font-display text-lg font-semibold">
              {store.name}
            </span>
            <span className="mt-1 block text-soft">{store.tagline}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function YourStores() {
  const userId = await getUserId();
  if (!userId) return null;
  const stores = await listStoresOf(userId);
  if (stores.length === 0) return null;
  return (
    <section aria-labelledby="yours">
      <h2 id="yours" className="font-display text-2xl font-semibold">
        Your accounts
      </h2>
      <ul className="panel mt-4 divide-y divide-line">
        {stores.map((store) => (
          <li
            key={store.id}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3"
          >
            <span className="mr-auto font-medium">{store.name}</span>
            {store.role !== "customer" && (
              <Link className="link text-sm" href={`/s/${store.slug}/admin`}>
                Back office
              </Link>
            )}
            <Link className="link text-sm" href={`/s/${store.slug}/bookings`}>
              My bookings
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
