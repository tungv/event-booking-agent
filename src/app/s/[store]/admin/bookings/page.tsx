import {
  GridListCell,
  GridListRow,
  GridListRowHeader,
} from "@tungv/ui-sdk-grid-list";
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
import { QueueCount, StaffGrid } from "@/components/staff-grid";
import { StaffListBoundary } from "@/components/staff-list-boundary";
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
import { staffListView } from "@/lib/staff-list";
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
        <StaffListBoundary name="bookings">
          <Suspense fallback={<Blocks count={4} height="h-28" />}>
            <BookingQueue {...props} />
          </Suspense>
        </StaffListBoundary>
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
  const query = await searchParams;
  const view = bookingView.parse(query.view);
  const list = staffListView(
    query,
    ["created", "customer", "event", "session"],
    [],
    "filter",
    "descending",
  );
  const { store, tenant } = await requireStaff(slug);
  const [bookings, counts] = await Promise.all([
    listBookingsForStaff(tenant, view, list),
    countBookings(tenant),
  ]);
  const expired = await listExpiredPayments(
    tenant,
    bookings.flatMap(({ paymentId }) => paymentId ?? []),
  );
  return (
    <>
      <nav aria-label="Filter" className="booking-queues flex flex-wrap gap-2">
        {bookingViews.map((option) => (
          <Link
            key={option}
            href={`/s/${slug}/admin/bookings?${new URLSearchParams({ view: option, size: String(list.size), sort: list.column, direction: list.direction, ...(list.q ? { q: list.q } : {}) })}`}
            aria-current={option === view ? "page" : undefined}
            className="btn btn-small aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-white"
          >
            {labels[option]}
            <QueueCount count={counts[option]} />
          </Link>
        ))}
      </nav>
      <div className="mt-5">
        <StaffGrid
          view={list}
          count={bookings[0]?.matchCount ?? 0}
          queue={view}
          noun="booking"
          placeholder="Search customers, events or references"
          columns={{ customer: "Customer", event: "Event", session: "Session" }}
          layout="grid-cols-[minmax(0,1fr)_auto_auto] @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]"
          created
          empty={empty[view]}
        >
          {bookings.map((booking) => (
            <GridListRow
              key={booking.id}
              value={booking.id}
              className="scroll-my-16 items-start gap-y-2 px-4 py-4 wrap-anywhere"
            >
              <BookingRow
                booking={booking}
                store={store}
                expired={
                  booking.paymentStatus === "unpaid" &&
                  expired.has(booking.paymentId ?? "")
                }
                later={booking.later}
              />
            </GridListRow>
          ))}
        </StaffGrid>
      </div>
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
  const andLater = (grid = false) =>
    later && (
      <CheckField grid={grid} name="later">
        Same for the later dates they booked with it
      </CheckField>
    );
  return (
    <>
      <GridListRowHeader className="col-span-full @2xl:col-span-1">
        <h2 className="font-semibold">
          {customer}
          {booking.customerName && (
            <span className="font-normal text-soft">
              {" "}
              {booking.customerEmail}
            </span>
          )}
        </h2>
      </GridListRowHeader>
      <GridListCell className="col-span-full @2xl:col-span-1">
        <p>
          {booking.eventTitle}, {seats(booking.seats)}
          {!(inShopify && booking.paymentStatus === "unpaid") &&
            `, ${formatMoney(booking.totalMinor, store.currency)}`}
          {booking.refundedMinor > 0 &&
            `, ${formatMoney(booking.refundedMinor, store.currency)} refunded`}
        </p>
      </GridListCell>
      <GridListCell className="col-span-full @2xl:col-span-1">
        <p className="text-sm text-soft">
          {formatSession(booking, store.timezone)} ·{" "}
          <span className="font-mono">{booking.reference}</span>
        </p>
      </GridListCell>
      <GridListCell className="col-span-full">
        <BookingBadges {...booking} inShopify={inShopify} expired={expired} />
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
            The order was cancelled in Shopify without refunding all of it. If
            the rest should go back, refund it there.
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
                    grid
                    name="intent"
                    value="accept"
                    className="btn btn-primary btn-small"
                  >
                    Accept
                  </SubmitButton>
                )}
                {canApprove && (
                  <SubmitButton
                    grid
                    name="intent"
                    value="mark-paid"
                    className="btn btn-small"
                  >
                    Approve payment
                  </SubmitButton>
                )}
                {refund && (
                  <SubmitButton
                    grid
                    name="intent"
                    value="refund"
                    className="btn btn-primary btn-small"
                  >
                    Approve refund
                  </SubmitButton>
                )}
                {andLater(true)}
              </ActionForm>
            )}
            {open && (
              <ConfirmForm
                grid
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
                {andLater()}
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
                grid
                small
                action={action}
                hidden={{ intent: "decline-refund" }}
                trigger="Decline refund"
                title="Decline this refund?"
                description={`${customer} keeps the booking’s cancellation, but not the ${formatMoney(booking.totalMinor - booking.refundedMinor, store.currency)}.`}
                confirm="Decline refund"
                dismiss="Go back"
              >
                {andLater()}
              </ConfirmForm>
            )}
            {refund && inShopify && (
              <p className="w-full text-[0.8125rem] text-soft">
                Approving refunds it through Shopify.
              </p>
            )}
          </div>
        )}
      </GridListCell>{" "}
    </>
  );
}
