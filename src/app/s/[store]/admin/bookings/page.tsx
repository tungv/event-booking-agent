import { GridListCell } from "@tungv/ui-sdk-grid-list";
import Link from "next/link";
import { Suspense } from "react";
import { BookingActionsMenu } from "@/components/booking-actions-menu";
import { buttonStyles } from "@/components/button";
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
  type BookingActivity,
  listBookingActivity,
} from "@/data/booking-activity";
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
import { formatDate, formatMoney, formatSession, seats } from "@/lib/format";
import { requireStaff } from "@/lib/session";
import { staffListView } from "@/lib/staff-list";
import { bookingView } from "@/lib/validation";
import { resolveBookingAction } from "../actions";
import { BookingCard } from "./booking-card";
import { BookingTimeline } from "./booking-timeline";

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
  const [expired, activity] = await Promise.all([
    listExpiredPayments(
      tenant,
      bookings.flatMap(({ paymentId }) => paymentId ?? []),
    ),
    listBookingActivity(
      tenant,
      bookings.map(({ id }) => id),
    ),
  ]);
  const byBooking = Map.groupBy(activity, (entry) => entry.bookingId);
  return (
    <>
      <nav aria-label="Filter" data-queues="" className="flex flex-wrap gap-2">
        {bookingViews.map((option) => (
          <Link
            key={option}
            href={`/s/${slug}/admin/bookings?${new URLSearchParams({ view: option, size: String(list.size), sort: list.column, direction: list.direction, ...(list.q ? { q: list.q } : {}) })}`}
            aria-current={option === view ? "page" : undefined}
            className={buttonStyles({
              small: true,
              className:
                "aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-white",
            })}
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
          layout="grid-cols-1"
          extraSorts={{
            created: "Created",
            session: "Session",
            customer: "Customer",
            event: "Event",
          }}
          empty={empty[view]}
        >
          {bookings.map((booking) => (
            <BookingRow
              key={booking.id}
              activity={byBooking.get(booking.id) ?? []}
              booking={booking}
              store={store}
              expired={
                booking.paymentStatus === "unpaid" &&
                expired.has(booking.paymentId ?? "")
              }
              later={booking.later}
            />
          ))}
        </StaffGrid>
      </div>
    </>
  );
}

function BookingRow({
  activity,
  booking,
  store,
  later,
  expired,
}: {
  activity: BookingActivity[];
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
  const primary = pending
    ? { intent: "accept", label: "Accept" }
    : canApprove
      ? { intent: "mark-paid", label: "Approve payment" }
      : refund
        ? { intent: "refund", label: "Approve refund" }
        : null;
  const showPayment = pending && canApprove;
  const cancelAction = (
    <BookingActionsMenu
      approvePayment={showPayment}
      hasPrimary={!!primary}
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
    </BookingActionsMenu>
  );
  const total =
    inShopify && unpaid
      ? undefined
      : formatMoney(booking.totalMinor, store.currency);
  const sharedReason = booking.cancelReason === booking.refundReason;
  const badges = (
    <BookingBadges {...booking} inShopify={inShopify} expired={expired} staff />
  );
  return (
    <BookingCard
      id={booking.id}
      customer={customer}
      email={booking.customerName ? booking.customerEmail : undefined}
      reference={booking.reference}
      event={booking.eventTitle}
      session={formatSession(booking, store.timezone)}
      date={formatDate(booking.startsAt, store.timezone)}
      seats={seats(booking.seats)}
      total={total}
      details={
        <>
          {booking.eventLocation && (
            <p className="-mt-4 mb-5 text-soft">{booking.eventLocation}</p>
          )}
          {badges}
          <dl className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3 border-y border-line py-5 [&>dt]:text-soft [&>dd]:text-right">
            <dt>Customer</dt>
            <dd>
              {customer}
              {booking.customerName && (
                <div className="text-soft">{booking.customerEmail}</div>
              )}
            </dd>
            <dt>Seats</dt>
            <dd>{booking.seats}</dd>
            {total && (
              <>
                <dt>Total</dt>
                <dd>{total}</dd>
              </>
            )}
            {booking.refundedMinor > 0 && (
              <>
                <dt>Refunded</dt>
                <dd>{formatMoney(booking.refundedMinor, store.currency)}</dd>
              </>
            )}
            {booking.note && (
              <>
                <dt>Note</dt>
                <dd>{booking.note}</dd>
              </>
            )}
            {booking.cancelReason && (
              <>
                <dt>{sharedReason ? "Reason" : "Cancellation"}</dt>
                <dd>{booking.cancelReason}</dd>
              </>
            )}
            {!sharedReason && booking.refundReason && (
              <>
                <dt>Refund reason</dt>
                <dd>{booking.refundReason}</dd>
              </>
            )}
          </dl>
          <BookingTimeline
            activity={activity}
            booking={booking}
            store={store}
          />
        </>
      }
    >
      {(booking.note ||
        booking.cancelReason ||
        booking.refundReason ||
        keptMoney(booking)) && (
        <GridListCell className="col-span-full space-y-1 text-sm">
          {booking.note && <p>Note: {booking.note}</p>}
          {booking.cancelReason && (
            <p>Cancelled because: {booking.cancelReason}</p>
          )}
          {!sharedReason && booking.refundReason && (
            <p>Refund reason: {booking.refundReason}</p>
          )}
          {keptMoney(booking) && (
            <p>
              The order was cancelled in Shopify without refunding all of it. If
              the rest should go back, refund it there.
            </p>
          )}
        </GridListCell>
      )}
      <GridListCell className="@container/footer col-span-full -mx-4 mt-1 border-t border-line px-4 py-2">
        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-y-2 [&_form>[role=alert]]:col-span-full">
          {badges}
          {(open || refund) && (
            <>
              {open && !showPayment && cancelAction}
              {refund && (
                <BookingActionsMenu
                  hasPrimary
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
                </BookingActionsMenu>
              )}
              {primary && (
                <ActionForm action={action} className="contents">
                  {later && (
                    <div className="order-last col-span-full">
                      {andLater(true)}
                    </div>
                  )}
                  {showPayment && cancelAction}
                  <SubmitButton
                    grid
                    name="intent"
                    value={primary.intent}
                    small
                    variant="default"
                    className="border-ink col-start-3 row-start-1 ml-1 bg-ink text-white hover:bg-soft"
                  >
                    {primary.label}
                  </SubmitButton>
                </ActionForm>
              )}
              {refund && inShopify && (
                <p className="col-span-full text-right text-[0.8125rem] text-soft">
                  Approving refunds it through Shopify.
                </p>
              )}
            </>
          )}
        </div>
      </GridListCell>
    </BookingCard>
  );
}
