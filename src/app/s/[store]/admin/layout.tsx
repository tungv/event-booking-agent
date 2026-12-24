import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminNav, AdminNavLink } from "@/components/admin-nav";
import { EventAssistant } from "@/components/event-assistant";
import { getStoreContext } from "@/lib/session";

type Props = LayoutProps<"/s/[store]/admin">;

export const metadata: Metadata = {
  title: "Back office",
  robots: { index: false },
};

export default function AdminLayout({ children, params }: Props) {
  return (
    <>
      <Suspense fallback={<div className="mb-8 h-10" />}>
        {params.then(({ store }) => (
          <AdminNav base={`/s/${store}/admin`}>
            <Suspense>
              <OwnerLinks slug={store} />
            </Suspense>
          </AdminNav>
        ))}
      </Suspense>
      {children}
      <Suspense>
        {params.then(({ store }) => (
          <EventAssistant slug={store} />
        ))}
      </Suspense>
    </>
  );
}

async function OwnerLinks({ slug }: { slug: string }) {
  const { membership } = await getStoreContext(slug);
  if (membership?.role !== "owner") return null;
  return (
    <AdminNavLink base={`/s/${slug}/admin`} path="/agent" label="AgentOps" />
  );
}
