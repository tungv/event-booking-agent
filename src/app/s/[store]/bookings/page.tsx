import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Blocks } from "@/components/skeleton";
import { BookingBadges } from "@/components/status";
import { listMyBookings } from "@/data/bookings";
import { formatMoney, formatSession, seats } from "@/lib/format";
import { getStoreContext, requireUser } from "@/lib/session";

type Props = PageProps<"/s/[store]/bookings">;

export const metadata: Metadata = { title: "My bookings" };

export default function BookingsPage({ params }: Props) {
  return (
    <>
      <h1 className="font-display text-4xl font-bold tracking-tight">
        My bookings
      </h1>
      <div className="mt-8">
        <Suspense fallback={<Blocks count={3} height="h-24" />}>
          <Bookings params={params} />
        </Suspense>
      </div>
    </>
  );
}

async function Bookings({ params }: Pick<Props, "params">) {
  const { store: slug } = await params;
  await requireUser(`/s/${slug}/bookings`);
  const { store, tenant } = await getStoreContext(slug);
  const bookings = await listMyBookings(tenant);
  if (bookings.length === 0) {
    return (
      <p className="panel p-6 text-soft">
        You haven’t booked anything at {store.name} yet.{" "}
        <Link href={`/s/${slug}`} className="link">
          See what’s on
        </Link>
      </p>
    );
  }
  return (
    <ul className="grid gap-4">
      {bookings.map((booking) => (
        <li
          key={booking.id}
          className="panel relative flex flex-wrap items-start gap-x-6 gap-y-3 p-5 hover:border-curtain"
        >
          <div className="min-w-0 flex-1 basis-72">
            <h2 className="font-display text-xl font-semibold">
              <Link
                href={`/s/${slug}/bookings/${booking.id}`}
                className="after:absolute after:inset-0"
              >
                {booking.eventTitle}
              </Link>
            </h2>
            <p className="mt-1 text-soft">
              {formatSession(booking, store.timezone)}
            </p>
            <p className="mt-1 text-sm text-soft">
              {seats(booking.seats)} ·{" "}
              {formatMoney(booking.totalMinor, store.currency)} ·{" "}
              <span className="font-mono">{booking.reference}</span>
            </p>
          </div>
          <BookingBadges {...booking} />
        </li>
      ))}
    </ul>
  );
}
