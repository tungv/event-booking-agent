import { OAuthConsent } from "@clerk/nextjs";
import { Suspense } from "react";
import { findMembership } from "@/data/accounts";
import { getStoreBySlug } from "@/data/stores";
import { consentAccess } from "@/lib/mcp-oauth";
import { getUserId } from "@/lib/session";

export const metadata = {
  title: "Review app access",
  robots: { index: false, follow: false },
};

export default function ConsentPage(props: PageProps<"/oauth-consent">) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-paper px-4 py-10 text-ink">
      <Suspense fallback={<p>Checking the access request…</p>}>
        <RequestDetails {...props} />
      </Suspense>
    </main>
  );
}

async function RequestDetails({ searchParams }: PageProps<"/oauth-consent">) {
  const userId = await getUserId();
  if (!userId)
    return (
      <p>Sign in to Doorlist and restart the connection from your agent.</p>
    );
  const { resource } = await searchParams;
  // Clerk uses this route for ordinary sign-in grants too.
  if (resource === undefined) return <OAuthConsent />;
  const access = consentAccess(resource);
  const store = access && (await getStoreBySlug(access.slug));
  if (!access || !store)
    return (
      <section className="max-w-md rounded-2xl bg-card p-8 shadow-sm">
        <h1 className="font-display text-2xl font-semibold">
          We couldn’t verify this request
        </h1>
        <p className="mt-3 text-soft">
          Close this tab and reconnect using the booking or owner URL from your
          store’s connection page. No access was granted.
        </p>
      </section>
    );

  if (
    access.owner &&
    (await findMembership(store.slug, userId))?.role !== "owner"
  ) {
    return (
      <section className="max-w-md rounded-2xl bg-card p-8 shadow-sm">
        <h1 className="font-display text-2xl font-semibold">
          Owner access unavailable
        </h1>
        <p className="mt-3 text-soft">
          Only an owner of {store.name} can approve this request. To manage your
          own reservations, reconnect with the personal bookings URL.
        </p>
      </section>
    );
  }
  return (
    <div className="grid w-full max-w-[60rem] items-center justify-items-center gap-8 lg:grid-cols-2 lg:gap-14">
      <section className="w-full max-w-[27rem]">
        <p className="text-sm font-semibold text-curtain">
          Doorlist · Review access
        </p>
        <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-4xl">
          {store.name}
        </h1>
        <p className="mt-1 text-sm text-soft [overflow-wrap:anywhere]">
          /s/{store.slug}
        </p>
        <h2 className="mt-6 text-lg font-semibold">
          {access.owner
            ? "Owner and personal booking access"
            : "Personal booking access only"}
        </h2>
        <p className="mt-2 text-soft">
          If you allow access, this app can act on your behalf at this store.
        </p>
        {access.owner && (
          <div className="mt-4 rounded-xl border border-curtain/20 bg-curtain-wash p-4 text-curtain-deep">
            <h3 className="font-semibold">Manage store events</h3>
            <p className="mt-1">
              View drafts and schedules, create draft or published events, and
              add sessions.
            </p>
            <p className="mt-2 font-semibold">
              It can cancel an entire event and the affected reservations.
            </p>
          </div>
        )}
        <h3 className="mt-5 font-semibold">Your reservations</h3>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 marker:text-curtain">
          <li>
            See your 200 most recent bookings, including references and payment
            status.
          </li>
          <li>
            Reserve seats, change dates or seat counts, cancel bookings and
            request refunds.
          </li>
          <li>
            Receive checkout links and payment deadlines. You complete payment
            yourself.
          </li>
        </ul>
        {!access.owner && (
          <p className="mt-4 font-medium text-open">
            This app can’t manage events or change other people’s bookings.
          </p>
        )}
        <p className="mt-4 border-t border-line pt-4 text-sm text-soft">
          Connecting creates a store account if needed. Access continues beyond
          this visit. Your agent may act without asking again.
        </p>
      </section>
      <div className="flex w-full min-w-0 justify-center">
        <OAuthConsent />
      </div>
    </div>
  );
}
