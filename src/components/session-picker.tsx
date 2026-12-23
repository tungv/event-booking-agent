import { SeatsLeft } from "@/components/status";
import type { Availability } from "@/data/events";
import { formatDate, formatTime } from "@/lib/format";
import { FieldNote } from "./form";

/** Native radio buttons, so picking a session needs no JavaScript. */
export function SessionPicker({
  sessions,
  timeZone,
  selected,
  legend = "Session",
}: {
  sessions: Availability[];
  timeZone: string;
  selected?: string;
  legend?: string;
}) {
  const initial =
    selected ?? sessions.find((session) => session.remaining > 0)?.sessionId;
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      {sessions.map((session) => {
        const full = session.remaining === 0 && session.sessionId !== selected;
        return (
          <label
            key={session.sessionId}
            className="flex items-start gap-3 rounded-lg border border-edge px-3 py-2.5 has-checked:border-curtain has-checked:bg-curtain-wash has-disabled:cursor-default has-disabled:border-line has-disabled:text-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-curtain"
          >
            <input
              type="radio"
              name="sessionId"
              value={session.sessionId}
              defaultChecked={session.sessionId === initial}
              disabled={full}
              required
              className="mt-1 accent-curtain focus-visible:outline-none"
            />
            <span className="text-sm">
              <span className="block font-medium">
                {formatDate(session.startsAt, timeZone)}
              </span>
              <span className="block text-soft">
                {formatTime(session.startsAt, timeZone)} –{" "}
                {formatTime(session.endsAt, timeZone)}
              </span>
            </span>
            <span className="ml-auto text-right text-[0.8125rem]">
              <SeatsLeft
                remaining={session.remaining}
                capacity={session.capacity}
              />
            </span>
          </label>
        );
      })}
      <FieldNote name="sessionId" />
    </fieldset>
  );
}
