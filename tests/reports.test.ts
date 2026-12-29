/** The numbers that staff get from their assistant. */
import { afterAll, describe, expect, test } from "bun:test";
import type { ModelMessage } from "ai";
import { createEventAgent } from "@/agent/event-agent";
import type { describeReport } from "@/agent/report";
import { joinStore } from "@/data/accounts";
import { cancelBooking, createBooking, resolveBooking } from "@/data/bookings";
import {
  cancelEvent,
  cancelSession,
  createEvent,
  getEventForStaff,
  updateEvent,
} from "@/data/events";
import { getReport } from "@/data/reports";
import { fromLocalInput } from "@/lib/time";
import { scriptedModel } from "../evals/scripted";
import {
  createWorld,
  destroyWorlds,
  type Given,
  type World,
} from "../evals/world";

process.env.TOOL_APPROVAL_SECRET ??= "only-for-tests-".repeat(3);

const worlds: string[] = [];
afterAll(() => destroyWorlds(worlds));

/**
 * A store with sessions 5, 7, 9, 10, 12, 14 and 21 days from now. Someone has 10 of
 * 10 seats in the first (₫8.5m), 1 of 8 in the second (₫450k) and 8 of 10 in the
 * one after 12 days (₫6.8m). None of that is paid or accepted.
 */
async function open(given: Given[] = []) {
  const world = await createWorld(given);
  worlds.push(world.store.id);
  return world;
}

type Output = ReturnType<typeof describeReport>;

/** What the model gets when it asks for a report. */
async function read(
  world: World,
  input: object,
  tenant = world.staff.tenant,
): Promise<Output & { error?: string }> {
  const agent = createEventAgent(
    {
      store: world.store,
      tenant,
      staffName: "",
      chatId: "chat",
      sent: [new Date()],
    },
    scriptedModel([{ tool: "readReport", input }, { say: "OK." }]),
  );
  const messages: ModelMessage[] = [{ role: "user", content: "Go" }];
  const { steps } = await agent.generate({ messages });
  const [result] = steps.flatMap((step) => step.toolResults);
  return result.output as Output & { error?: string };
}

const days = (world: World, from: number, until: number) => ({
  from: world.inDays(from).date,
  until: world.inDays(until).date,
});

const values = (title: string) => ({
  title,
  slug: title.toLowerCase().replaceAll(" ", "-"),
  summary: "",
  description: "",
  location: "",
  priceMinor: 100_000,
  status: "published" as const,
});

/** An event with sessions of an hour, for 4 people each. */
async function addEvent(world: World, title: string, starts: string[]) {
  const { tenant } = world.staff;
  const sessions = starts.map((start) => {
    const startsAt = fromLocalInput(start, world.store.timezone);
    return {
      startsAt,
      endsAt: new Date(+startsAt + 3_600_000),
      capacity: 4,
    };
  });
  const id = await createEvent(tenant, values(title), [], sessions);
  const event = await getEventForStaff(tenant, id);
  return { id, sessions: event?.sessions.map((s) => s.id) ?? [] };
}

const book = async (world: World, sessionId: string, seats: number) =>
  (
    await createBooking(world.customer.tenant, world.customer.accountId, {
      sessionId,
      seats,
      note: "Peanut allergy",
    })
  ).id;

describe("sessions", () => {
  test("are counted with their seats, whatever is listed", async () => {
    const world = await open();
    const period = days(world, 0, 13);
    const all = await read(world, period);
    expect(all.sessionsHeld).toMatchObject({
      count: 5,
      seatsBooked: 19,
      seats: 58,
      empty: 2,
      full: 1,
      cancelled: 0,
    });
    expect(all.sessionsHeld.lowestOccupancy.map((e) => e.seatsBooked)).toEqual([
      0, 0, 1, 18,
    ]);
    expect(all.sessionsHeld.list).toHaveLength(5);
    expect(all.sessionsHeld.perEvent[0]).toMatchObject({
      event: "Phở from scratch",
      sessions: 2,
      seatsBooked: 18,
      seats: 20,
    });

    const listed = async (only: string) => {
      const { sessionsHeld } = await read(world, { ...period, only });
      expect(sessionsHeld.count).toBe(5);
      return sessionsHeld.list.map(({ event }) => event);
    };
    expect(await listed("empty")).toEqual([
      "Lantern-lit rooftop dinner",
      "First time on the wheel",
    ]);
    expect(await listed("full")).toEqual(["Phở from scratch"]);

    const { eventId } = all.sessionsHeld.perEvent[0];
    const one = await read(world, { ...period, eventId });
    expect(one.sessionsHeld).toMatchObject({ count: 2, seatsBooked: 18 });
    expect(one.bookingsMade.seats).toBe(18);
  });

  test("belong to the day it is at the store", async () => {
    const world = await open();
    const [on, after] = [world.inDays(30).date, world.inDays(31).date];
    // In UTC, the first two are on the day before, and the third is on this one.
    await addEvent(world, "Around midnight", [
      `${on}T00:00`,
      `${on}T06:59`,
      `${on}T23:59`,
      `${after}T00:00`,
    ]);
    const { period, sessionsHeld } = await read(world, days(world, 30, 30));
    expect(sessionsHeld.count).toBe(3);
    expect(period).not.toContain("–");
    expect((await read(world, days(world, 30, 31))).sessionsHeld.count).toBe(4);
  });

  test("are left out if they're cancelled, or nobody could book them", async () => {
    const world = await open();
    const { tenant } = world.staff;
    const at = `${world.inDays(30).date}T10:00`;
    const off = await addEvent(world, "Called off", [at]);
    await cancelEvent(tenant, off.id, "");
    const partly = await addEvent(world, "One date less", [at, at]);
    const gone = { reason: "", later: false };
    await cancelSession(tenant, partly.sessions[0], gone);
    const draft = await addEvent(world, "Never booked", [at]);
    const unlisted = await addEvent(world, "Booked before", [at]);
    await book(world, unlisted.sessions[0], 3);
    for (const [{ id }, title] of [
      [draft, "Never booked"],
      [unlisted, "Booked before"],
    ] as const) {
      await updateEvent(tenant, id, { ...values(title), status: "draft" }, []);
    }

    const { sessionsHeld } = await read(world, days(world, 30, 30));
    expect(sessionsHeld).toMatchObject({ count: 2, cancelled: 2 });
    // They're at the same time, so in any order.
    const unlistedOnes = sessionsHeld.list.filter((s) => "unlisted" in s);
    expect(unlistedOnes.map(({ event }) => event)).toEqual(["Booked before"]);
    expect(sessionsHeld.list.map(({ event }) => event).sort()).toEqual([
      "Booked before",
      "One date less",
    ]);
  });

  test("are cut from a long list, but not from the totals", async () => {
    const world = await open();
    const { date } = world.inDays(30);
    const starts = Array.from(
      { length: 40 },
      (_, n) =>
        `${date}T${String(8 + Math.floor(n / 4)).padStart(2, "0")}:${n % 4}0`,
    );
    await addEvent(world, "All day long", starts);
    const { sessionsHeld } = await read(world, days(world, 30, 30));
    expect(sessionsHeld).toMatchObject({
      count: 40,
      seats: 160,
      empty: 40,
      listNotShown: 10,
    });
    expect(sessionsHeld.list).toHaveLength(30);
  });
});

describe("money", () => {
  test("is in one place, for each way a booking can end", async () => {
    const world = await open();
    const { tenant } = world.staff;
    const { date } = world.inDays(40);
    const { sessions } = await addEvent(
      world,
      "Money",
      Array.from({ length: 7 }, (_, n) => `${date}T${10 + n}:00`),
    );
    const ids: string[] = [];
    // 1 to 4 seats, so that every sum is different.
    for (const [n, seats] of [1, 2, 3, 4, 1, 2, 3].entries()) {
      ids.push(await book(world, sessions[n], seats));
    }
    const [paid, , requested, refunded, declined, dropped, kept] = ids;
    for (const id of [paid, requested, refunded, declined, kept]) {
      await resolveBooking(tenant, id, "mark-paid", "");
    }
    for (const id of [requested, refunded, declined]) {
      await resolveBooking(tenant, id, "cancel", "");
    }
    await resolveBooking(tenant, refunded, "refund", "");
    await resolveBooking(tenant, declined, "decline-refund", "");
    // Cancelled before they paid, so nobody owes anyone.
    const leave = { reason: "", requestRefund: false };
    await cancelBooking(world.customer.tenant, dropped, leave);
    // Paid, cancelled, and never asked for it back.
    await cancelBooking(world.customer.tenant, kept, leave);

    const { sessionsHeld } = await read(world, days(world, 40, 40));
    expect(sessionsHeld).toMatchObject({
      // 1 seat that's paid, 1 whose refund was declined, and 3 not asked for.
      paid: "₫500,000",
      stillToBePaid: "₫200,000",
      refundsToDecide: "₫300,000",
      refunded: "₫400,000",
    });
  });

  test("is still due for what was cancelled", async () => {
    const world = await open([
      { event: "wheel", session: 0, seats: 2, paid: true },
    ]);
    const { tenant } = world.staff;
    const wheel = await getReport(tenant, {
      from: new Date(),
      until: new Date(Date.now() + 11 * 86_400_000),
    });
    const id = wheel.money.find(({ title }) => title.includes("wheel"));
    await cancelEvent(tenant, id?.eventId ?? "", "Ill");
    const { sessionsHeld, waitingNow } = await read(world, days(world, 10, 10));
    expect(sessionsHeld).toMatchObject({
      count: 0,
      cancelled: 1,
      paid: "₫0",
      refundsToDecide: "₫1,900,000",
    });
    expect(waitingNow.refundsToDecide).toBe(1);
  });

  test("of new bookings is counted by the day they were made", async () => {
    const world = await open([{ event: "coffee", session: 2, seats: 2 }]);
    const today = await read(world, days(world, 0, 0));
    expect(today.sessionsHeld).toMatchObject({ count: 0, paid: "₫0" });
    expect(today.bookingsMade).toMatchObject({
      count: 4,
      cancelledOrDeclinedSince: 0,
      seats: 21,
      stillToBePaid: "₫16,650,000",
    });
    expect(today.waitingNow).toEqual({
      bookingsToAccept: 4,
      refundsToDecide: 0,
      unpaidBookings: 4,
    });
    const later = await read(world, days(world, 20, 22));
    expect(later.bookingsMade.count).toBe(0);
    expect(later.sessionsHeld.stillToBePaid).toBe("₫900,000");
  });
});

describe("a report", () => {
  test("says nothing about who booked", async () => {
    const world = await open();
    const { sessions } = await addEvent(world, "Private", [
      `${world.inDays(3).date}T10:00`,
    ]);
    await book(world, sessions[0], 1);
    const text = JSON.stringify(await read(world, days(world, 0, 60)));
    expect(text).toContain("Private");
    for (const secret of ["Linh", "Casey", "@example.com", "Peanut"]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toContain(world.neighbour);
  });

  test("has nothing of a store for anyone who isn't its staff", async () => {
    const world = await open();
    const other = await open();
    const { storeId } = world.staff.tenant;
    const stranger = { storeId, userId: other.staff.tenant.userId };
    await joinStore(stranger, { name: "", email: "" });
    const { sessionsHeld, bookingsMade, waitingNow } = await read(
      world,
      days(world, 0, 13),
      stranger,
    );
    expect(sessionsHeld.stillToBePaid).toBe("₫0");
    expect(bookingsMade.count).toBe(0);
    expect(waitingNow.bookingsToAccept).toBe(0);
  });

  test.each([
    ["ends before it starts", [2, 1], "until can't be before from"],
    ["is about more than a year", [0, 366], "a year at most"],
  ])("is refused if it %s", async (_, [from, until], message) => {
    const world = await open();
    expect((await read(world, days(world, from, until))).error).toContain(
      message,
    );
  });
});
