import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthControls } from "@/components/auth-controls";
import { EventAssistant } from "@/components/event-assistant";
import { SidebarItem, SidebarLayout, SidebarNav } from "@/components/sidebar";
import { StoreSwitcher } from "@/components/store-switcher";
import { countBookings } from "@/data/bookings";
import { getStoreBySlug, listStoresOf } from "@/data/stores";
import { getStoreContext, getUserId } from "@/lib/session";

type Props = LayoutProps<"/s/[store]/admin">;

export const metadata: Metadata = {
  title: "Back office",
  robots: { index: false },
};

export default function AdminLayout({ children, params }: Props) {
  return (
    <SidebarLayout
      title={
        <Suspense>
          {params.then(({ store }) => (
            <StoreName slug={store} />
          ))}
        </Suspense>
      }
      account={<AuthControls />}
      sidebar={
        <Suspense fallback={<div className="flex-1" />}>
          {params.then(({ store }) => (
            <Sidebar slug={store} />
          ))}
        </Suspense>
      }
    >
      {children}
      <Suspense>
        {params.then(({ store }) => (
          <EventAssistant slug={store} />
        ))}
      </Suspense>
    </SidebarLayout>
  );
}

async function StoreName({ slug }: { slug: string }) {
  return (await getStoreBySlug(slug))?.name;
}

function Sidebar({ slug }: { slug: string }) {
  const base = `/s/${slug}/admin`;
  return (
    <>
      <div className="border-b border-stage-line p-3">
        <Suspense fallback={<div className="h-11" />}>
          <Stores slug={slug} />
        </Suspense>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <SidebarNav label="Back office">
          <SidebarItem icon="overview" href={base} within={null}>
            Overview
          </SidebarItem>
          <SidebarItem
            icon="bookings"
            href={`${base}/bookings`}
            badge={
              <Suspense>
                <ToDecide slug={slug} />
              </Suspense>
            }
          >
            Bookings
          </SidebarItem>
          <SidebarItem icon="events" href={`${base}/events`}>
            Events
          </SidebarItem>
          <SidebarItem icon="hosts" href={`${base}/hosts`}>
            Hosts
          </SidebarItem>
          <SidebarItem icon="accounts" href={`${base}/accounts`}>
            Accounts
          </SidebarItem>
          <Suspense>
            <OwnerItems slug={slug} />
          </Suspense>
        </SidebarNav>
        <SidebarNav label="Outside the back office" className="mt-auto">
          <SidebarItem icon="store" href={`/s/${slug}`} within={null}>
            Your store’s page
          </SidebarItem>
          <SidebarItem icon="explore" href="/explore?others=on">
            Explore other events
          </SidebarItem>
        </SidebarNav>
      </div>
    </>
  );
}

async function Stores({ slug }: { slug: string }) {
  const [store, userId] = await Promise.all([
    getStoreBySlug(slug),
    getUserId(),
  ]);
  if (!store || !userId) return null;
  const stores = await listStoresOf(userId);
  return (
    <StoreSwitcher
      store={store}
      stores={stores.filter(({ role }) => role !== "customer")}
    />
  );
}

/** How many bookings wait for them. Actions on bookings refresh this too. */
async function ToDecide({ slug }: { slug: string }) {
  const { membership, tenant } = await getStoreContext(slug);
  if (!membership || membership.role === "customer") return null;
  const { review, refunds } = await countBookings(tenant);
  const count = review + refunds;
  if (count === 0) return null;
  return (
    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-curtain px-1.5 text-xs font-semibold text-white tabular-nums group-data-folded/layout:absolute group-data-folded/layout:top-0.5 group-data-folded/layout:right-0.5 group-data-folded/layout:h-4 group-data-folded/layout:min-w-4 group-data-folded/layout:px-1 group-data-folded/layout:text-[0.625rem]">
      <span>
        {count}
        <span className="sr-only"> to decide</span>
      </span>
    </span>
  );
}

async function OwnerItems({ slug }: { slug: string }) {
  const { membership } = await getStoreContext(slug);
  if (membership?.role !== "owner") return null;
  return (
    <>
      <SidebarItem icon="agent" href={`/s/${slug}/admin/agent`}>
        AgentOps
      </SidebarItem>
      <SidebarItem icon="store" href={`/s/${slug}/admin/shopify`}>
        Shopify
      </SidebarItem>
    </>
  );
}
