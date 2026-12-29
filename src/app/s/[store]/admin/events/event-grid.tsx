import {
  GridListAction,
  GridListCell,
  GridListRow,
  GridListRowHeader,
} from "@tungv/ui-sdk-grid-list";
import Link from "next/link";
import { StaffGrid } from "@/components/staff-grid";
import { EventBadge } from "@/components/status";
import type { StaffEventView } from "@/data/events";
import type { EventStatus } from "@/db/schema";

type EventRow = {
  id: string;
  title: string;
  status: EventStatus;
  price: string;
  hosts: string | null;
  created: string;
  booked: number;
  capacity: number;
  sessions: number;
};

export function EventGrid({
  count,
  events,
  slug,
  view,
}: {
  count: number;
  events: EventRow[];
  slug: string;
  view: StaffEventView;
}) {
  const path = `/s/${slug}/admin/events`;
  return (
    <div className="mt-6">
      <StaffGrid
        view={view}
        count={count}
        noun="event"
        placeholder="Search events or hosts"
        filterKey="status"
        filters={{
          "": "All statuses",
          published: "Published",
          draft: "Draft",
          cancelled: "Cancelled",
        }}
        columns={{ title: "Event", booked: "Booked", status: "Status" }}
        layout="grid-cols-[minmax(0,1fr)_auto_6rem]"
        extraSorts={{ created: "Created" }}
        openRow
      >
        {events.map((event) => (
          <GridListRow
            key={event.id}
            value={event.id}
            className="scroll-my-16 gap-y-2 px-4 py-4"
          >
            <GridListRowHeader className="col-span-full min-w-0 wrap-anywhere @lg:col-span-1">
              <h2 className="font-semibold">
                <GridListAction
                  render={<Link href={`${path}/${event.id}`} />}
                  className="after:absolute after:inset-0"
                >
                  {event.title}
                </GridListAction>
              </h2>
              <p className="text-sm text-soft">
                {event.price}
                {event.hosts && ` · with ${event.hosts}`}
              </p>
              <p className="mt-1 text-xs text-soft">Created {event.created}</p>
            </GridListRowHeader>
            <GridListCell className="col-span-2 text-sm tabular-nums @lg:col-span-1">
              {event.sessions === 0 ? (
                "No sessions"
              ) : (
                <>
                  {event.booked} of {event.capacity}
                  <span className="@lg:sr-only"> seats booked</span>
                  <div
                    className="mt-1.5 h-1 w-24 overflow-hidden rounded-full bg-line"
                    aria-hidden="true"
                  >
                    <div
                      className="h-full bg-curtain"
                      style={{
                        width: `${event.capacity ? (100 * event.booked) / event.capacity : 0}%`,
                      }}
                    />
                  </div>
                </>
              )}
            </GridListCell>
            <GridListCell>
              <EventBadge status={event.status} />
            </GridListCell>
          </GridListRow>
        ))}
      </StaffGrid>
    </div>
  );
}
