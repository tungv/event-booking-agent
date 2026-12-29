import type { BookingActivity } from "@/data/booking-activity";
import type { Booking } from "@/data/bookings";
import type { PublicStore } from "@/data/stores";
import type { BookingChange } from "@/db/schema";
import { formatDate, formatMoney, formatTime, seats } from "@/lib/format";

const sources = {
  customer: "Customer",
  staff: "Staff",
  support: "Support assistant",
  mcp: "MCP",
  shopify: "Shopify",
  system: "System",
};

function describe(change: BookingChange, store: PublicStore) {
  const lines: string[] = [];
  if (change.created)
    lines.push(
      change.seats
        ? `Booking created · ${seats(change.seats)}`
        : "Booking created",
    );
  if (change.status)
    lines.push(
      {
        pending: "Awaiting confirmation",
        confirmed: "Booking confirmed",
        cancelled: "Booking cancelled",
        rejected: "Booking declined",
      }[change.status],
    );
  if (change.previousSeats && change.seats)
    lines.push(`Seats changed from ${change.previousSeats} to ${change.seats}`);
  if (change.start && change.previousStart) {
    const when = (iso: string, end?: string) => {
      const time = new Date(iso);
      return `${formatDate(time, store.timezone)}, ${formatTime(time, store.timezone)}${end ? ` – ${formatTime(new Date(end), store.timezone)}` : ""}`;
    };
    lines.push(
      `Moved from ${when(change.previousStart, change.previousEnd)} to ${when(change.start, change.end)}`,
    );
  }
  if (change.refundStarted) lines.push("Refund initiated");
  if (change.payment)
    lines.push(
      {
        paid: "Payment recorded",
        unpaid: "Payment pending",
        not_required: "No payment required",
        refund_requested: "Refund requested",
        refunded: "Payment refunded",
        refund_declined: "Refund declined",
      }[change.payment],
    );
  if (change.totalMinor !== undefined)
    lines.push(`New total · ${formatMoney(change.totalMinor, store.currency)}`);
  if (change.refundedMinor !== undefined)
    lines.push(
      `Total refunded · ${formatMoney(change.refundedMinor, store.currency)}`,
    );
  return lines;
}

export function BookingTimeline({
  activity,
  booking,
  store,
}: {
  activity: BookingActivity[];
  booking: Booking;
  store: PublicStore;
}) {
  const entries = activity.map(({ id, at, source, name, changes }) => ({
    id,
    at,
    lines: describe(changes, store),
    actor: !name
      ? sources[source]
      : source === "support"
        ? `Support assistant for ${name}`
        : `${sources[source]} · ${name}`,
  }));
  // Older bookings have no creation event. Never infer who made a change.
  if (!activity.some((entry) => entry.changes.created)) {
    if (
      !entries.length &&
      Math.floor(+booking.updatedAt / 60000) >
        Math.floor(+booking.createdAt / 60000)
    ) {
      entries.push({
        id: -1,
        at: booking.updatedAt,
        lines: ["Last updated"],
        actor: "",
      });
    }
    entries.push({
      id: 0,
      at: booking.createdAt,
      lines: ["Booking created"],
      actor: "",
    });
  }
  return (
    <section className="mt-5">
      <h3 className="font-semibold">Booking activity</h3>
      <p className="mt-1 text-xs text-soft">Newest first · {store.timezone}</p>
      <ol className="mt-4">
        {entries.map(({ id, at, lines, actor }) => (
          <li
            key={id}
            className="relative ml-1 border-l border-line pb-5 pl-4 last:border-transparent before:absolute before:top-1.5 before:-left-[4.5px] before:size-2 before:rounded-full before:bg-edge first:before:bg-ink"
          >
            {lines.map((line) => (
              <p key={line} className="font-medium">
                {line}
              </p>
            ))}
            {actor && <p className="text-soft">{actor}</p>}
            <time className="text-xs text-soft" dateTime={at.toISOString()}>
              {formatDate(at, store.timezone)}, {formatTime(at, store.timezone)}
            </time>
          </li>
        ))}
      </ol>
    </section>
  );
}
