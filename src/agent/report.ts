import type { Money, Report } from "@/data/reports";
import type { PublicStore } from "@/data/stores";
import { formatAmount, formatDate, formatSession } from "@/lib/format";

/** The model reads all of it, so long lists are cut. The totals never are. */
const mostSessions = 30;
const mostEvents = 15;

export type Only = "empty" | "full";

const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);

/** A report in words and numbers, for the model and for the panel in the chat. */
export function describeReport(
  { sessions, cancelled, money, made }: Report,
  waiting: { review: number; unpaid: number; refunds: number },
  store: PublicStore,
  { from, until, only }: { from: Date; until: Date; only?: Only },
) {
  const amount = (minor: number) => formatAmount(minor, store.currency);
  const amounts = (of: Money) => ({
    paid: amount(of.paid),
    stillToBePaid: amount(of.unpaid),
    refundsToDecide: amount(of.refundRequested),
    refunded: amount(of.refunded),
  });
  const day = (date: Date) => formatDate(date, store.timezone);
  // `until` is where the next day starts.
  const [first, last] = [day(from), day(new Date(+until - 1))];

  const isEmpty = (s: Report["sessions"][number]) => s.booked === 0;
  const isFull = (s: Report["sessions"][number]) => s.booked >= s.capacity;
  const seats = (of: Report["sessions"]) => ({
    seatsBooked: sum(of.map((s) => s.booked)),
    seats: sum(of.map((s) => s.capacity)),
  });
  const listed = sessions.filter(
    (s) => !only || (only === "empty" ? isEmpty(s) : isFull(s)),
  );

  const titles = new Map(
    [...sessions, ...money].map(({ eventId, title }) => [eventId, title]),
  );
  const perEvent = [...titles]
    .map(([eventId, event]) => {
      const own = sessions.filter((s) => s.eventId === eventId);
      const its = money.find((m) => m.eventId === eventId);
      return {
        eventId,
        event,
        sessions: own.length,
        ...seats(own),
        paid: amount(its?.paid ?? 0),
        stillToBePaid: amount(its?.unpaid ?? 0),
      };
    })
    .sort((a, b) => b.seatsBooked - a.seatsBooked);

  const all = (key: keyof Money) => sum(money.map((m) => m[key]));
  return {
    period: first === last ? first : `${first} – ${last}`,
    sessionsHeld: {
      count: sessions.length,
      ...seats(sessions),
      empty: sessions.filter(isEmpty).length,
      full: sessions.filter(isFull).length,
      cancelled,
      ...amounts({
        paid: all("paid"),
        unpaid: all("unpaid"),
        refundRequested: all("refundRequested"),
        refunded: all("refunded"),
      }),
      lowestOccupancy: perEvent
        .filter((e) => e.seats > 0)
        .sort((a, b) => a.seatsBooked / a.seats - b.seatsBooked / b.seats)
        .slice(0, 5)
        .map(({ event, seats, seatsBooked }) => ({
          event,
          seats,
          seatsBooked,
        })),
      perEvent: perEvent.slice(0, mostEvents),
      ...(perEvent.length > mostEvents && {
        eventsNotShown: perEvent.length - mostEvents,
      }),
      list: listed.slice(0, mostSessions).map((s) => ({
        event: s.title,
        when: formatSession(s, store.timezone),
        seatsBooked: s.booked,
        seats: s.capacity,
        ...(s.eventStatus === "draft" && { unlisted: true }),
      })),
      ...(listed.length > mostSessions && {
        listNotShown: listed.length - mostSessions,
      }),
    },
    bookingsMade: {
      count: made.count,
      cancelledOrDeclinedSince: made.closed,
      seats: made.seats,
      ...amounts(made),
    },
    waitingNow: {
      bookingsToAccept: waiting.review,
      refundsToDecide: waiting.refunds,
      unpaidBookings: waiting.unpaid,
    },
  };
}
