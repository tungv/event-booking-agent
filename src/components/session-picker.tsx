import type { Availability } from "@/data/events";
import { formatDate, formatTime } from "@/lib/format";
import { toLocalInput } from "@/lib/time";
import { TimeSlotPicker } from "./time-slot-picker";

/**
 * Pick one of an event's sessions, or with `several`, also later ones in the same
 * series. Dates become text here, on the server, so
 * they don't depend on what the browser knows about time zones and languages.
 */
export function SessionPicker({
  sessions,
  timeZone,
  selected,
  several,
}: {
  sessions: Availability[];
  timeZone: string;
  selected?: string;
  several?: boolean;
}) {
  return (
    <TimeSlotPicker
      name="sessionId"
      label="Date and time"
      timeZone={timeZone}
      held={selected}
      several={several}
      slots={sessions.map((session) => ({
        id: session.sessionId,
        day: toLocalInput(session.startsAt, timeZone).slice(0, 10),
        date: formatDate(session.startsAt, timeZone),
        time: `${formatTime(session.startsAt, timeZone)} – ${formatTime(session.endsAt, timeZone)}`,
        remaining: session.remaining,
        capacity: session.capacity,
        series: session.seriesId,
      }))}
    />
  );
}
