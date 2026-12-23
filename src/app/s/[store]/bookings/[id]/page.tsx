import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AddToCalendar } from "@/components/add-to-calendar";
import { ConfirmForm } from "@/components/confirm-form";
import { ActionForm, SubmitButton, TextArea } from "@/components/form";
import { SeatsInput } from "@/components/seats-input";
import { SessionPicker } from "@/components/session-picker";
import { Blocks } from "@/components/skeleton";
import { BookingBadges } from "@/components/status";
import { type Booking, getMyBooking } from "@/data/bookings";
import type { Availability } from "@/data/events";
import type { PublicStore } from "@/data/stores";
import { toCalendarEntry } from "@/lib/booking-calendar";
import { googleCalendarUrl, outlookCalendarUrl } from "@/lib/calendar";
import { formatMoney, formatSession, seats } from "@/lib/format";
import { getLiveSessions } from "@/lib/live";
import { getStoreContext, requireUser } from "@/lib/session";
import { id as idSchema } from "@/lib/validation";
import {
  cancelBookingAction,
  changeBookingAction,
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

async function BookingDetails({ params }: Pick<Props, "params">) {
  const { store: slug, id } = await params;
  const path = `/s/${slug}/bookings/${id}`;
  await requireUser(path);
  if (!idSchema.safeParse(id).success) notFound();
  const { store, tenant } = await getStoreContext(slug);
  const booking = await getMyBooking(tenant, { id });
  if (!booking) notFound();

  const requestHeaders = await headers();
  const host = requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? "http";
  const entry = toCalendarEntry(booking, store, `${protocol}://${host}`);

  const sessions = await getLiveSessions(store.id);
  // A session leaves the live list once it starts, or when it's cancelled.
  const upcoming = sessions.some((s) => s.sessionId === booking.sessionId);
  const open = booking.status === "pending" || booking.status === "confirmed";

  return (
    <div className="grid gap-8">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <h1 className="mr-auto font-display text-4xl font-bold tracking-tight">
          {headline[booking.status]}
        </h1>
        {open && upcoming && (
          <AddToCalendar
            google={googleCalendarUrl(entry)}
            outlook={outlookCalendarUrl(entry)}
            file={`${path}/calendar.ics`}
          />
        )}
      </div>

      <div className="ticket">
        <div className="ticket-body p-6">
          <h2 className="font-display text-2xl font-semibold">
            <Link
              href={`/s/${slug}/events/${booking.eventSlug}`}
              className="hover:text-curtain"
            >
              {booking.eventTitle}
            </Link>
          </h2>
          <p className="mt-2">{formatSession(booking, store.timezone)}</p>
          <p className="text-soft">{booking.eventLocation}</p>
          <p className="mt-4">
            <BookingBadges {...booking} />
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
        <dl className="ticket-stub grid grid-cols-2 content-center gap-3 p-5 text-sm sm:grid-cols-1">
          <div>
            <dt className="text-soft">Booking</dt>
            <dd className="font-mono font-medium">{booking.reference}</dd>
          </div>
          <div>
            <dt className="text-soft">Seats</dt>
            <dd className="font-medium">{booking.seats}</dd>
          </div>
          <div>
            <dt className="text-soft">Total</dt>
            <dd className="font-medium">
              {formatMoney(booking.totalMinor, store.currency)}
            </dd>
          </div>
        </dl>
      </div>

      {open && upcoming && (
        <ChangeBooking
          store={store}
          booking={booking}
          sessions={sessions.filter((s) => s.eventId === booking.eventId)}
        />
      )}
      {booking.status === "cancelled" && booking.paymentStatus === "paid" && (
        <RefundOffer store={store} booking={booking} />
      )}
    </div>
  );
}

function ChangeBooking({
  store,
  booking,
  sessions,
}: {
  store: PublicStore;
  booking: Booking;
  sessions: Availability[];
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
      className="panel grid gap-6 p-6 lg:grid-cols-[minmax(0,1fr)_18rem]"
    >
      <div>
        <h2 id="change" className="font-display text-xl font-semibold">
          Change this booking
        </h2>
        <p className="mt-1 mb-5 text-soft">
          {booking.status === "confirmed"
            ? "The store will need to confirm it again."
            : "Pick another session or a different number of seats."}
        </p>
        <ActionForm
          action={changeBookingAction.bind(null, store.slug, booking.id)}
          className="grid gap-5"
        >
          {/* Keyed, so they start over when the booking changes, from here or
              from the chat. The form isn't, or it would lose its own result. */}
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
              The number of seats is fixed once a booking is paid. To change it,
              cancel and book again.
            </p>
          )}
          <SubmitButton pending="Saving…" className="btn justify-self-start">
            Save changes
          </SubmitButton>
        </ActionForm>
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
          {paid && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="requestRefund"
                defaultChecked
                className="accent-curtain"
              />
              Ask for a refund of{" "}
              {formatMoney(booking.totalMinor, store.currency)}
            </label>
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
  const amount = formatMoney(booking.totalMinor, store.currency);
  return (
    <section className="panel flex flex-wrap items-center justify-between gap-4 p-6">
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
