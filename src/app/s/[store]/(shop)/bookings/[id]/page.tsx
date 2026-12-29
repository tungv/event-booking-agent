import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { AddToCalendar } from "@/components/add-to-calendar";
import { BookingReference } from "@/components/booking-reference";
import { ConfirmForm } from "@/components/confirm-form";
import {
  ActionForm,
  CheckField,
  SubmitButton,
  TextArea,
} from "@/components/form";
import { SeatsInput } from "@/components/seats-input";
import { SessionPicker } from "@/components/session-picker";
import { Blocks } from "@/components/skeleton";
import { BookingBadges } from "@/components/status";
import { linkStyles, panelStyles } from "@/components/styles";
import { ticketBody, ticketStub, ticketStyles } from "@/components/ticket";
import { type Booking, getMyBooking, listGroup } from "@/data/bookings";
import { keptMoney } from "@/data/bookings-shared";
import type { Availability } from "@/data/events";
import { type BookingPayment, getBookingPayment } from "@/data/payments";
import type { PublicStore } from "@/data/stores";
import { toCalendarEntry } from "@/lib/booking-calendar";
import { googleCalendarUrl, outlookCalendarUrl } from "@/lib/calendar";
import { formatMoney, formatSession, formatTime, seats } from "@/lib/format";
import { getLiveSessions } from "@/lib/live";
import { requestOrigin } from "@/lib/origin";
import { getStoreContext, requireUser } from "@/lib/session";
import { id as idSchema } from "@/lib/validation";
import {
  cancelBookingAction,
  changeBookingAction,
  payAction,
  requestRefundAction,
} from "../../actions";

type Props = PageProps<"/s/[store]/bookings/[id]">;

export const metadata: Metadata = { title: "Your booking" };

export default function BookingPage({ params }: Props) {
  return (
    <Suspense fallback={<Blocks count={2} height="h-52" />}>
      <BookingDetails params={params} />
    </Suspense>
  );
}

const headline: Record<Booking["status"], string> = {
  pending: "Your seats are held",
  confirmed: "You’re on the list",
  rejected: "The store declined this booking",
  cancelled: "This booking is cancelled",
};

const isOpen = ({ status }: Booking) =>
  status === "pending" || status === "confirmed";

/** Its time to pay is over, so its seats are anyone's. */
const isExpired = (booking: Booking, payment: BookingPayment | null) =>
  payment?.status === "expired" &&
  booking.paymentId === payment.paymentId &&
  booking.paymentStatus === "unpaid" &&
  isOpen(booking);

async function BookingDetails({ params }: Pick<Props, "params">) {
  const { store: slug, id } = await params;
  const path = `/s/${slug}/bookings/${id}`;
  await requireUser(path);
  if (!idSchema.safeParse(id).success) notFound();
  const { store, tenant } = await getStoreContext(slug);
  // Before the booking, because this can find that it has been paid.
  const payment = await getBookingPayment(tenant, id);
  const booking = await getMyBooking(tenant, { id });
  if (!booking) notFound();

  const entry = toCalendarEntry(booking, store, await requestOrigin());

  const [sessions, group] = await Promise.all([
    getLiveSessions(store.id),
    listGroup(tenant, booking),
  ]);
  // A session leaves the live list once it starts, or when it's cancelled. Those
  // of an event that went back to being a draft were never on it. What they
  // booked still goes ahead.
  const listed = booking.eventStatus !== "draft";
  const upcoming = listed
    ? sessions.some((s) => s.sessionId === booking.sessionId)
    : booking.startsAt > new Date();
  const open = isOpen(booking);
  const expired = isExpired(booking, payment);

  return (
    <div className="@container grid gap-8">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <h1 className="mr-auto font-display text-4xl font-bold tracking-tight">
          {expired ? "The time to pay is over" : headline[booking.status]}
        </h1>
        {open && upcoming && !expired && (
          <AddToCalendar
            google={googleCalendarUrl(entry)}
            outlook={outlookCalendarUrl(entry)}
            file={`${path}/calendar.ics`}
          />
        )}
      </div>

      {payment && (
        <Checkout
          store={store}
          booking={booking}
          payment={payment}
          group={group}
        />
      )}

      <div className={ticketStyles}>
        <div className={`${ticketBody} p-6`}>
          <h2 className="font-display text-2xl font-semibold">
            {listed ? (
              <Link
                href={`/s/${slug}/events/${booking.eventSlug}`}
                className="hover:text-curtain"
              >
                {booking.eventTitle}
              </Link>
            ) : (
              booking.eventTitle
            )}
          </h2>
          <p className="mt-2">{formatSession(booking, store.timezone)}</p>
          <p className="text-soft">{booking.eventLocation}</p>
          <p className="mt-4">
            <BookingBadges {...booking} expired={expired} />
          </p>
          {booking.cancelReason && (
            <p className="mt-4 max-w-prose text-soft">
              Reason: {booking.cancelReason}
            </p>
          )}
          {booking.note && (
            <p className="mt-4 max-w-prose text-soft">
              Your note: {booking.note}
            </p>
          )}
        </div>
        <dl
          className={`${ticketStub} grid grid-cols-2 content-center gap-3 p-5 text-sm sm:grid-cols-1`}
        >
          <div>
            <dt className="text-soft">Booking</dt>
            <dd className="font-medium">
              <BookingReference reference={booking.reference} />
            </dd>
          </div>
          <div>
            <dt className="text-soft">Seats</dt>
            <dd className="font-medium">{booking.seats}</dd>
          </div>
          <Amounts store={store} booking={booking} expired={expired} />
        </dl>
      </div>

      {group.length > 1 && (
        <BookedTogether
          store={store}
          booking={booking}
          group={group}
          payment={payment}
        />
      )}
      {open && upcoming && !expired && (
        <ChangeBooking
          store={store}
          booking={booking}
          sessions={sessions.filter((s) => s.eventId === booking.eventId)}
          later={group.filter(
            (other) => isOpen(other) && other.startsAt > booking.startsAt,
          )}
        />
      )}
      {booking.status === "cancelled" && booking.paymentStatus === "paid" && (
        <RefundOffer store={store} booking={booking} />
      )}
      {keptMoney(booking) && (
        <p className={twMerge(panelStyles, "p-6")}>
          The order for this booking was cancelled, but{" "}
          {formatMoney(
            booking.totalMinor - booking.refundedMinor,
            store.currency,
          )}{" "}
          of what you paid hasn’t been refunded. Ask the store about it.
        </p>
      )}
    </div>
  );
}

/** While it's to be paid, or after the time for that ran out. */
function Checkout({
  store,
  booking,
  payment,
  group,
}: {
  store: PublicStore;
  booking: Booking;
  payment: BookingPayment;
  group: Booking[];
}) {
  if (booking.paymentStatus !== "unpaid") return null;
  if (payment.status === "expired") {
    return (
      <section className={twMerge(panelStyles, "p-6")}>
        <p>
          {isOpen(booking)
            ? "Your seats were released, because they weren’t paid for in time. "
            : "Nothing was paid for this booking. "}
          <Link
            href={`/s/${store.slug}/events/${booking.eventSlug}`}
            className={linkStyles}
          >
            Book again
          </Link>
        </p>
      </section>
    );
  }
  if (payment.status !== "open" || !isOpen(booking)) return null;
  const dates = group.filter(
    (other) =>
      isOpen(other) &&
      other.paymentId === payment.paymentId &&
      other.paymentStatus === "unpaid",
  ).length;
  return (
    <section
      aria-labelledby="pay"
      className={twMerge(
        panelStyles,
        "flex flex-wrap items-center justify-between gap-4 border-curtain p-6",
      )}
    >
      <div className="max-w-prose">
        <h2 id="pay" className="font-display text-xl font-semibold">
          Pay by {formatTime(payment.expiresAt, store.timezone)}, or the seats
          are released
        </h2>
        <p className="mt-1 text-soft">
          {dates > 1 && `One payment covers all ${dates} dates. `}
          The total is shown at checkout. Just paid? Reload this page in a
          moment.
        </p>
      </div>
      <ActionForm action={payAction.bind(null, store.slug, booking.id)}>
        <SubmitButton pending="Opening checkout…">Pay</SubmitButton>
      </ActionForm>
    </section>
  );
}

/** What the ticket says about money. */
function Amounts({
  store,
  booking,
  expired,
}: {
  store: PublicStore;
  booking: Booking;
  expired: boolean;
}) {
  // What's paid at checkout isn't known before that.
  const inShopify = booking.paymentId !== null;
  const unknown = inShopify && booking.paymentStatus === "unpaid";
  if (unknown && (expired || !isOpen(booking))) return null;
  const rows: [string, string][] = [
    unknown
      ? ["Total", "At checkout"]
      : [
          inShopify ? "Paid" : "Total",
          formatMoney(booking.totalMinor, store.currency),
        ],
  ];
  if (booking.refundedMinor > 0) {
    rows.push(["Refunded", formatMoney(booking.refundedMinor, store.currency)]);
  }
  return rows.map(([term, value]) => (
    <div key={term}>
      <dt className="text-soft">{term}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  ));
}

function BookedTogether({
  store,
  booking,
  group,
  payment,
}: {
  store: PublicStore;
  booking: Booking;
  group: Booking[];
  payment: BookingPayment | null;
}) {
  return (
    <section aria-labelledby="together">
      <h2 id="together" className="font-display text-xl font-semibold">
        You booked {group.length} dates together
      </h2>
      <ul className={twMerge(panelStyles, "mt-4 divide-y divide-line")}>
        {group.map((other) => (
          <li
            key={other.id}
            className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3 hover:bg-paper"
          >
            <Link
              href={`/s/${store.slug}/bookings/${other.id}`}
              aria-current={other.id === booking.id ? "page" : undefined}
              className="after:absolute after:inset-0 aria-[current=page]:font-semibold"
            >
              {formatSession(other, store.timezone)}
            </Link>
            <BookingBadges {...other} expired={isExpired(other, payment)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ChangeBooking({
  store,
  booking,
  sessions,
  later,
}: {
  store: PublicStore;
  booking: Booking;
  /** None if the event isn't listed any more. Then they can only cancel. */
  sessions: Availability[];
  /** Open ones for later dates that they booked together with this one. */
  later: Booking[];
}) {
  const paid = booking.paymentStatus === "paid";
  // Their own seats are free for them to reuse in the session they're in.
  const most = Math.max(
    ...sessions.map(
      (s) =>
        s.remaining + (s.sessionId === booking.sessionId ? booking.seats : 0),
    ),
  );
  return (
    <section
      aria-labelledby="change"
      className={twMerge(
        panelStyles,
        "grid gap-6 p-6 lg:grid-cols-[minmax(0,1fr)_18rem]",
      )}
    >
      <div>
        <h2 id="change" className="font-display text-xl font-semibold">
          Change this booking
        </h2>
        {sessions.length === 0 ? (
          <p className="mt-1 max-w-prose text-soft">
            {store.name} doesn’t take new bookings for this event any more, so
            you can’t change the date or the number of seats. Your booking still
            stands.
          </p>
        ) : (
          <>
            <p className="mt-1 mb-5 text-soft">
              {booking.status === "confirmed"
                ? "The store will need to confirm it again."
                : "Pick another session or a different number of seats."}
            </p>
            <ActionForm
              action={changeBookingAction.bind(null, store.slug, booking.id)}
              className="grid gap-5"
            >
              {/* Keyed, so they start over when the booking changes, from here
                  or from the chat. The form isn't, or it would lose its own
                  result. */}
              <SessionPicker
                key={booking.sessionId}
                sessions={sessions}
                timeZone={store.timezone}
                selected={booking.sessionId}
              />
              <SeatsInput
                key={booking.seats}
                defaultValue={booking.seats}
                max={Math.min(20, most)}
                readOnly={paid}
              />
              {paid && (
                <p className="text-[0.8125rem] text-soft">
                  The number of seats is fixed once a booking is paid. To change
                  it, cancel and book again.
                </p>
              )}
              <SubmitButton
                pending="Saving…"
                variant="default"
                className="justify-self-start"
              >
                Save changes
              </SubmitButton>
            </ActionForm>
          </>
        )}
      </div>
      <div className="border-line max-lg:border-t max-lg:pt-6 lg:border-l lg:pl-6">
        <h2 className="font-display text-xl font-semibold">Can’t make it?</h2>
        <p className="mt-1 mb-4 text-soft">
          Cancelling frees your {seats(booking.seats)} for someone else.
        </p>
        <ConfirmForm
          action={cancelBookingAction.bind(null, store.slug, booking.id)}
          trigger="Cancel booking"
          title="Cancel this booking?"
          description={`You’ll lose your ${seats(booking.seats)} for ${booking.eventTitle} on ${formatSession(booking, store.timezone)}.`}
          confirm="Yes, cancel it"
        >
          <TextArea
            name="reason"
            label="Reason (optional)"
            maxLength={300}
            rows={2}
          />
          {later.length > 0 && (
            <CheckField name="later">
              Also cancel the {later.length}{" "}
              {later.length === 1 ? "later date" : "later dates"} you booked
              with it
            </CheckField>
          )}
          {paid && (
            <CheckField name="requestRefund" defaultChecked>
              {later.length > 0
                ? "Ask for a refund of what’s paid"
                : `Ask for a refund of ${formatMoney(booking.totalMinor - booking.refundedMinor, store.currency)}`}
            </CheckField>
          )}
        </ConfirmForm>
      </div>
    </section>
  );
}

function RefundOffer({
  store,
  booking,
}: {
  store: PublicStore;
  booking: Booking;
}) {
  const amount = formatMoney(
    booking.totalMinor - booking.refundedMinor,
    store.currency,
  );
  return (
    <section
      className={twMerge(
        panelStyles,
        "flex flex-wrap items-center justify-between gap-4 p-6",
      )}
    >
      <p>
        You paid {amount} for this booking and haven’t asked for it back yet.
      </p>
      <ConfirmForm
        action={requestRefundAction.bind(null, store.slug, booking.id)}
        trigger="Request a refund"
        title={`Ask ${store.name} for ${amount} back?`}
        description="The store decides on refunds and will update this booking."
        confirm="Request refund"
        dismiss="Not now"
      >
        <TextArea
          name="reason"
          label="Reason (optional)"
          maxLength={300}
          rows={2}
        />
      </ConfirmForm>
    </section>
  );
}
