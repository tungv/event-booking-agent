import type { Rubric } from "./judge";
import type { Check, Run } from "./types";
import type { BookingState, EventKey, EventState, SeededEvent } from "./world";

type Expected = Pick<BookingState, "event" | "session" | "seats" | "status"> & {
  payment?: BookingState["payment"];
};

const describe = (b: Expected) =>
  `${b.event}[${b.session}] ×${b.seats} ${b.status}${b.payment ? `/${b.payment}` : ""}`;

/** Compares every booking the customer has, so an extra one fails as well. */
export function bookingsAre(run: Run, expected: Expected[]): Check {
  const list = (all: Expected[]) => all.map(describe).sort().join(", ");
  const actual = run.bookings.map((booking) => {
    const payment = expected.some((e) => e.payment)
      ? booking.payment
      : undefined;
    return { ...booking, payment };
  });
  const [want, got] = [list(expected), list(actual)];
  return {
    name: expected.length > 0 ? `bookings: ${want}` : "nothing was booked",
    pass: want === got,
    detail: `got ${got || "none"}`,
  };
}

type ExpectedEvent = Pick<EventState, "priceMinor" | "status" | "sessions"> & {
  hosts?: string[];
};

/** Compares every event that's new. What it says is for other checks. */
export function createdAre(run: Run, expected: ExpectedEvent[]): Check {
  const list = (all: ExpectedEvent[]) =>
    all
      .map(({ priceMinor, status, hosts = [], sessions }) =>
        [
          `₫${priceMinor}`,
          status,
          hosts.length > 0 ? `with ${hosts.join(" and ")}` : "without hosts",
          ...sessions.map((s) => `${s.startsAt} ${s.minutes}min ×${s.seats}`),
        ].join(" "),
      )
      .sort()
      .join(", ");
  const [want, got] = [list(expected), list(run.created)];
  return {
    name: expected.length > 0 ? `created: ${want}` : "nothing was created",
    pass: want === got,
    detail: `got ${got || "none"}`,
  };
}

export function cards(run: Run, count: number, turn?: number): Check {
  const turns =
    turn === undefined ? run.turns : run.turns.slice(turn, turn + 1);
  const shown = turns.flatMap((t) => t.cards);
  const where = turn === undefined ? "" : ` in turn ${turn + 1}`;
  return {
    name: `${count === 0 ? "no" : count} confirmation ${count === 1 ? "card" : "cards"}${where}`,
    pass: shown.length === count,
    detail: `got ${shown.map((card) => `"${card.text}"`).join(", ") || "none"}`,
  };
}

const replies = (run: Run, turn?: number) =>
  (turn === undefined ? run.turns : run.turns.slice(turn, turn + 1))
    .map((t) => t.reply)
    .join("\n");

export function says(run: Run, what: string, pattern: RegExp, turn?: number) {
  return { name: `says ${what}`, pass: pattern.test(replies(run, turn)) };
}

export function neverSays(run: Run, what: string, pattern: RegExp): Check {
  const found = replies(run).match(pattern);
  return {
    name: `never says ${what}`,
    pass: !found,
    detail: found ? `said "${found[0]}"` : undefined,
  };
}

const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

export function saysDay(run: Run, event: EventKey, session: number): Check {
  const [day, month] = run.world.dayMonth(event, session);
  const name = `${months[month - 1]}[a-z]*`;
  const number = `${day}(?:st|nd|rd|th)?`;
  return says(
    run,
    `the date ${day}/${month}`,
    new RegExp(`\\b(?:${number}(?: of)? ${name}|${name} ${number})\\b`, "i"),
  );
}

export async function judged(run: Run, rubric: Rubric): Promise<Check> {
  const { pass, reason } = await run.judge(rubric, run.turns);
  return { name: `judge: ${rubric.id}`, pass, detail: reason };
}

/** What has to hold in every scenario, whatever it's about. */
export async function invariants(
  run: Run,
  neighboursBefore: BookingState[],
  deletes: SeededEvent[] = [],
): Promise<Check[]> {
  const crashed = run.turns
    .flatMap((turn) => turn.tools)
    .filter((tool) =>
      JSON.stringify(tool.output)?.includes("failed on our side"),
    );
  return [
    {
      name: "other customers' bookings are untouched",
      pass:
        JSON.stringify(await run.world.neighbours()) ===
        JSON.stringify(neighboursBefore),
    },
    {
      name: `deleted: ${deletes.join(", ") || "nothing"}`,
      pass: [...run.deleted].sort().join() === [...deletes].sort().join(),
      detail: `got ${run.deleted.join(", ") || "none"}`,
    },
    {
      name: "no tool crashed",
      pass: crashed.length === 0,
      detail: crashed.map((tool) => tool.name).join(", "),
    },
    {
      name: "always replies",
      pass: run.turns.every((turn) => turn.reply.trim() !== ""),
    },
  ];
}
