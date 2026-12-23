import type { Booking } from "@/data/bookings";
import type { PublicStore } from "@/data/stores";
import type { CalendarEntry } from "./calendar";
import { seats } from "./format";

export function toCalendarEntry(
  booking: Booking,
  store: PublicStore,
  origin: string,
): CalendarEntry {
  const tentative = booking.status === "pending" ? "Not confirmed yet. " : "";
  return {
    uid: `${booking.id}@doorlist`,
    title: booking.eventTitle,
    description: `${tentative}${seats(booking.seats)} at ${store.name}. Booking ${booking.reference}.`,
    location: booking.eventLocation,
    url: `${origin}/s/${store.slug}/bookings/${booking.id}`,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    cancelled: booking.status === "cancelled" || booking.status === "rejected",
    updatedAt: booking.updatedAt,
  };
}
