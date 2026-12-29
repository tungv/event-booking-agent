import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { AgentLink } from "@/components/agent-link";
import { BookingReference } from "@/components/booking-reference";
import { Blocks } from "@/components/skeleton";
import { BookingBadges } from "@/components/status";
import { linkStyles, panelStyles } from "@/components/styles";
import { type Booking, listMyBookings } from "@/data/bookings";
import { getBookingPayment } from "@/data/payments";
import type { PublicStore } from "@/data/stores";
import { formatMoney, formatSession, formatTime, seats } from "@/lib/format";
import { getStoreContext, requireUser } from "@/lib/session";

type Props = PageProps<"/s/[store]/bookings">;

export const metadata: Metadata = { title: "My bookings" };

export default function BookingsPage({ params }: Props) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-4xl font-bold tracking-tight">
          My bookings
        </h1>
        <Suspense>
          <AgentLink params={params} />
        </Suspense>
      </div>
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
  const { bookings, payments } = await readBookings(tenant);
  if (bookings.length === 0) {
    return (
      <p className={twMerge(panelStyles, "p-6 text-soft")}>
        You haven’t booked anything at {store.name} yet.{" "}
        <Link href={`/s/${slug}`} className={linkStyles}>
          See what’s on
        </Link>
      </p>
    );
  }
  return (
    <ul className="grid gap-4">
      {bookings.map((booking) => {
        const payment =
          isDue(booking) && payments.get(booking.paymentId as string);
        return (
          <li
            key={booking.id}
            className={twMerge(
              panelStyles,
              "relative flex flex-wrap items-start gap-x-6 gap-y-3 p-5 hover:border-curtain",
            )}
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
                {seats(booking.seats)} · {cost(booking, store)}
                <BookingReference reference={booking.reference} />
              </p>
              {payment && payment.status === "open" && (
                <p className="mt-1 text-sm font-medium">
                  Pay by {formatTime(payment.expiresAt, store.timezone)}, or the
                  seats are released.
                </p>
              )}
            </div>
            <BookingBadges
              {...booking}
              expired={payment ? payment.status === "expired" : false}
            />
          </li>
        );
      })}
    </ul>
  );
}

/** Booked, and still to be paid at checkout. */
const isDue = ({ paymentId, paymentStatus, status }: Booking) =>
  paymentId !== null &&
  paymentStatus === "unpaid" &&
  (status === "pending" || status === "confirmed");

/**
 * Their bookings, and the payments of those that are still to be paid. Looking at
 * a payment can find that it was paid, so the bookings are read again after.
 */
async function readBookings(tenant: Parameters<typeof listMyBookings>[0]) {
  const before = await listMyBookings(tenant);
  // Dates booked together share one payment.
  const due = new Map(
    before.filter(isDue).map(({ paymentId, id }) => [paymentId as string, id]),
  );
  const payments = new Map(
    await Promise.all(
      [...due].map(
        async ([paymentId, bookingId]) =>
          [paymentId, await getBookingPayment(tenant, bookingId)] as const,
      ),
    ),
  );
  const bookings = due.size > 0 ? await listMyBookings(tenant) : before;
  return { bookings, payments };
}

/** What it cost. Nothing to say while checkout has yet to work that out. */
function cost(booking: Booking, store: PublicStore) {
  if (booking.paymentId && booking.paymentStatus === "unpaid") return null;
  return `${formatMoney(booking.totalMinor, store.currency)} · `;
}
