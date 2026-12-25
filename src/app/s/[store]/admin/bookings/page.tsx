import Link from "next/link";
import { Suspense } from "react";
import { ConfirmForm } from "@/components/confirm-form";
import {
  ActionForm,
  CheckField,
  SubmitButton,
  TextArea,
} from "@/components/form";
import { Blocks } from "@/components/skeleton";
import { BookingBadges } from "@/components/status";
import {
  type Booking,
  countBookings,
  listBookingsForStaff,
} from "@/data/bookings";
import {
  type BookingView,
  bookingViews,
  keptMoney,
} from "@/data/bookings-shared";
import { listExpiredPayments } from "@/data/payments";
import type { PublicStore } from "@/data/stores";
import { formatMoney, formatSession, seats } from "@/lib/format";
import { requireStaff } from "@/lib/session";
import { bookingView } from "@/lib/validation";
import { resolveBookingAction } from "../actions";

type Props = PageProps<"/s/[store]/admin/bookings">;

export default function BookingsAdminPage(props: Props) {
  return (
    <>
      <h1 className="font-display text-3xl font-bold tracking-tight">
        Bookings
      </h1>
      <div className="mt-6">
        <Suspense fallback={<Blocks count={4} height="h-28" />}>
          <BookingQueue {...props} />
        </Suspense>
      </div>
    </>
  );
}

const labels: Record<BookingView, string> = {
  review: "To accept",
  unpaid: "Unpaid",
  refunds: "Refunds",
  all: "All",
};
const empty: Record<BookingView, string> = {
  review: "Nothing is waiting for you. New bookings land here first.",
  unpaid: "Everyone has paid.",
  refunds: "There are no refund requests to decide.",
  all: "Nobody has booked anything yet.",
};

async function BookingQueue({ params, searchParams }: Props) {
  const { store: slug } = await params;
  const view = bookingView.parse((await searchParams).view);
  const { store, tenant } = await requireStaff(slug);
  const [bookings, counts] = await Promise.all([
    listBookingsForStaff(tenant, view),
    countBookings(tenant),
  ]);
  const expired = await listExpiredPayments(
    tenant,
    bookings.flatMap(({ paymentId }) => paymentId ?? []),
  );
  return (
    <>
      <nav aria-label="Filter" className="flex flex-wrap gap-2">
        {bookingViews.map((option) => (
          <Link
            key={option}
            href={`/s/${slug}/admin/bookings?view=${option}`}
            aria-current={option === view ? "page" : undefined}
            className="btn btn-small aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-white"
          >
            {labels[option]}
            <span className="tabular-nums opacity-75">{counts[option]}</span>
          </Link>
        ))}
      </nav>
      {bookings.length === 0 ? (
        <p className="panel mt-5 p-6 text-soft">{empty[view]}</p>
      ) : (
        <ul className="mt-5 grid gap-4">
          {bookings.map((booking) => (
            <li key={booking.id} className="panel p-5">
              <BookingRow
                booking={booking}
                store={store}
                expired={
                  booking.paymentStatus === "unpaid" &&
                  expired.has(booking.paymentId ?? "")
                }
                // The ones that resolveBooking changes along with it.
                later={bookings.some(
                  (other) =>
                    booking.groupId !== null &&
                    other.groupId === booking.groupId &&
                    other.accountId === booking.accountId &&
                    other.status === booking.status &&
                    other.paymentStatus === booking.paymentStatus &&
                    other.startsAt > booking.startsAt,
                )}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function BookingRow({
  booking,
  store,
  later,
  expired,
}: {
  booking: Booking;
  store: PublicStore;
  /** Its time to pay in Shopify ran out. */
  expired: boolean;
  /** Whether they booked later dates with it that need the same decision. */
  later: boolean;
}) {
  const action = resolveBookingAction.bind(null, store.slug, booking.id);
  const open = booking.status === "pending" || booking.status === "confirmed";
  const pending = booking.status === "pending";
  const inShopify = booking.paymentId !== null;
  const unpaid = open && booking.paymentStatus === "unpaid";
  // Only Shopify can say that one of its own was paid.
  const canApprove = unpaid && !inShopify;
  const refund = booking.paymentStatus === "refund_requested";
  const customer = booking.customerName || booking.customerEmail || "Customer";
  const andLater = later && (
    <CheckField name="later">
      Same for the later dates they booked with it
    </CheckField>
  );
  return (
    <>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="font-semibold">
            {customer}
            {booking.customerName && (
              <span className="font-normal text-soft">
                {" "}
                {booking.customerEmail}
              </span>
            )}
          </h2>
          <p className="mt-1">
            {booking.eventTitle}, {seats(booking.seats)}
            {!(inShopify && booking.paymentStatus === "unpaid") &&
              `, ${formatMoney(booking.totalMinor, store.currency)}`}
            {booking.refundedMinor > 0 &&
              `, ${formatMoney(booking.refundedMinor, store.currency)} refunded`}
          </p>
          <p className="text-sm text-soft">
            {formatSession(booking, store.timezone)} ·{" "}
            <span className="font-mono">{booking.reference}</span>
          </p>
        </div>
        <BookingBadges {...booking} inShopify={inShopify} expired={expired} />
      </div>
      {booking.note && <p className="mt-3 text-sm">Note: {booking.note}</p>}
      {booking.cancelReason && (
        <p className="mt-3 text-sm">
          Cancelled because: {booking.cancelReason}
        </p>
      )}
      {booking.refundReason && (
        <p className="mt-1 text-sm">Refund reason: {booking.refundReason}</p>
      )}
      {keptMoney(booking) && (
        <p className="mt-3 text-sm">
          The order was cancelled in Shopify without refunding all of it. If the
          rest should go back, refund it there.
        </p>
      )}
      {(open || refund) && (
        <div className="mt-4 flex flex-wrap items-start gap-2">
          {(pending || canApprove || refund) && (
            <ActionForm
              action={action}
              className="flex flex-wrap items-center gap-2"
            >
              {pending && (
                <SubmitButton
                  name="intent"
                  value="accept"
                  className="btn btn-primary btn-small"
                >
                  Accept
                </SubmitButton>
              )}
              {canApprove && (
                <SubmitButton
                  name="intent"
                  value="mark-paid"
                  className="btn btn-small"
                >
                  Approve payment
                </SubmitButton>
              )}
              {refund && (
                <SubmitButton
                  name="intent"
                  value="refund"
                  className="btn btn-primary btn-small"
                >
                  Approve refund
                </SubmitButton>
              )}
              {andLater}
            </ActionForm>
          )}
          {open && (
            <ConfirmForm
              small
              action={action}
              hidden={{ intent: pending ? "decline" : "cancel" }}
              trigger={pending ? "Decline" : "Cancel booking"}
              title={`${pending ? "Decline" : "Cancel"} ${customer}’s booking?`}
              description={
                booking.paymentStatus === "paid"
                  ? "It’s paid, so it will move to your refund queue."
                  : "Their seats go back on sale."
              }
              confirm={pending ? "Decline booking" : "Yes, cancel it"}
            >
              {andLater}
              <TextArea
                name="reason"
                label="Reason"
                hint="The customer sees this."
                maxLength={300}
                rows={2}
              />
            </ConfirmForm>
          )}
          {refund && (
            <ConfirmForm
              small
              action={action}
              hidden={{ intent: "decline-refund" }}
              trigger="Decline refund"
              title="Decline this refund?"
              description={`${customer} keeps the booking’s cancellation, but not the ${formatMoney(booking.totalMinor - booking.refundedMinor, store.currency)}.`}
              confirm="Decline refund"
              dismiss="Go back"
            >
              {andLater}
            </ConfirmForm>
          )}
          {refund && inShopify && (
            <p className="w-full text-[0.8125rem] text-soft">
              Approving refunds it through Shopify.
            </p>
          )}
        </div>
      )}
    </>
  );
}
