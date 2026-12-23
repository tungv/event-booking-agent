import { getMyBooking } from "@/data/bookings";
import { toCalendarEntry } from "@/lib/booking-calendar";
import { buildIcs } from "@/lib/calendar";
import { getStoreContext } from "@/lib/session";
import { id as idSchema } from "@/lib/validation";

export async function GET(
  request: Request,
  { params }: RouteContext<"/s/[store]/bookings/[id]/calendar.ics">,
) {
  const { store: slug, id } = await params;
  const { store, tenant } = await getStoreContext(slug);
  const booking =
    tenant.userId && idSchema.safeParse(id).success
      ? await getMyBooking(tenant, { id })
      : null;
  if (!booking) return new Response("Not found", { status: 404 });
  const entry = toCalendarEntry(booking, store, new URL(request.url).origin);
  return new Response(buildIcs(entry), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${booking.eventSlug}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}
