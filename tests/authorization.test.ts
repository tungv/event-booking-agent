/**
 * Runs against a real Neon database (see setup.ts). It creates two throwaway stores
 * and deletes them afterwards.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { joinStore, listAccounts, setAccountRole } from "@/data/accounts";
import {
  cancelBooking,
  changeBooking,
  createBooking,
  getMyBooking,
  listBookingsForStaff,
  listMyBookings,
  requestRefund,
  resolveBooking,
} from "@/data/bookings";
import {
  addSession,
  cancelEvent,
  createEvent,
  deleteEvent,
  getAvailability,
  getPublicEvent,
  listEventsForStaff,
  updateEvent,
} from "@/data/events";
import { createHost, listHosts } from "@/data/hosts";
import { createStore } from "@/data/stores";
import {
  addStep,
  endRun,
  getConversation,
  listConversations,
  startRun,
} from "@/data/traces";
import { withTenant } from "@/db/client";
import {
  agentConversations,
  agentRuns,
  agentSteps,
  bookings,
  eventSessions,
  events,
  storeAccounts,
} from "@/db/schema";

const run = crypto.randomUUID().slice(0, 8);
const user = (name: string) => `test_${run}_${name}`;
const hour = 60 * 60 * 1000;
const inHours = (hours: number) => new Date(Date.now() + hours * hour);

type Shop = Awaited<ReturnType<typeof openStore>>;
let a: Shop;
let b: Shop;
let owner: Client;

const details = {
  summary: "",
  description: "",
  location: "",
  status: "published" as const,
};

async function openStore(name: string) {
  const ownerId = user(`${name}_owner`);
  const storeId = await createStore(ownerId, {
    slug: `test-${run}-${name}`,
    name,
    tagline: "",
    timezone: "UTC",
    currency: "AUD",
  });
  const as = (userId: string | null) => ({ storeId, userId });
  const staff = { storeId, userId: ownerId };
  const newEvent = async (
    title: string,
    capacity: number,
    priceMinor = 5000,
  ) => {
    const slug = `${title}-${crypto.randomUUID().slice(0, 6)}`;
    const eventId = await createEvent(
      staff,
      { ...details, title, slug, priceMinor },
      [],
    );
    for (const start of [24, 48]) {
      await addSession(staff, eventId, {
        startsAt: inHours(start),
        endsAt: inHours(start + 1),
        capacity,
      });
    }
    const sessions = (await getAvailability(as(null))).filter(
      (s) => s.eventId === eventId,
    );
    return { eventId, slug, first: sessions[0], second: sessions[1] };
  };
  const customer = async (who: string) => {
    const tenant = { storeId, userId: user(who) };
    const accountId = await joinStore(tenant, {
      name: who,
      email: `${who}@example.com`,
    });
    return { ...tenant, accountId };
  };
  return { storeId, ownerId, staff, as, newEvent, customer };
}

const remaining = async (shop: Shop, sessionId: string) =>
  (await getAvailability(shop.as(null))).find((s) => s.sessionId === sessionId)
    ?.remaining;

const code = async (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error) => error.code ?? error,
  );

beforeAll(async () => {
  owner = new Client({
    connectionString: process.env.DATABASE_URL_UNPOOLED?.replace(
      "sslmode=require",
      "sslmode=verify-full",
    ),
  });
  await owner.connect();
  [a, b] = await Promise.all([openStore("a"), openStore("b")]);
});

afterAll(async () => {
  const ids = [a?.storeId, b?.storeId].filter(Boolean);
  await owner.query("delete from bookings where store_id = any($1)", [ids]);
  await owner.query("delete from stores where id = any($1)", [ids]);
  await owner.end();
});

describe("tenant isolation", () => {
  test("requests run without the owner role's RLS bypass", async () => {
    const result = await withTenant(a.staff, (tx) =>
      tx.execute(sql`select current_user::text as role`),
    );
    expect(result.rows[0].role).toBe("app_user");
  });

  test("identity does not leak to the next user of a pooled connection", async () => {
    await listEventsForStaff(a.staff);
    const result = await withTenant({ storeId: null, userId: null }, (tx) =>
      tx.execute(
        sql`select app.current_user_id() as user_id, app.current_store_id() as store_id`,
      ),
    );
    expect(result.rows[0]).toEqual({ user_id: null, store_id: null });
  });

  test("an owner of one store is nobody in another", async () => {
    const { eventId } = await b.newEvent("secret", 5);
    const intruder = { storeId: b.storeId, userId: a.ownerId };
    expect(await listAccounts(intruder)).toEqual([]);
    expect(
      await code(createHost(intruder, { name: "x", title: "", bio: "" })),
    ).toBe("FORBIDDEN");
    expect(await code(cancelEvent(intruder, eventId, "ha"))).toBe("NOT_FOUND");
    expect(await code(deleteEvent(intruder, eventId))).toBe("NOT_FOUND");
  });

  test("a query that forgets its store filter still sees one store", async () => {
    await a.newEvent("mine", 5);
    await b.newEvent("theirs", 5);
    const rows = await withTenant(a.staff, (tx) =>
      tx.select({ storeId: events.storeId }).from(events),
    );
    expect(new Set(rows.map((r) => r.storeId))).toEqual(new Set([a.storeId]));
  });

  test("a booking can't point at another store's session", async () => {
    const theirs = await b.newEvent("foreign", 5);
    const customer = await a.customer("crosser");
    expect(
      await code(
        createBooking(customer, customer.accountId, {
          sessionId: theirs.first.sessionId,
          seats: 1,
          note: "",
        }),
      ),
    ).toBe("SESSION_NOT_FOUND");
  });

  test("one person has separate accounts and bookings per store", async () => {
    const inA = await a.customer("both");
    const inB = await b.customer("both");
    expect(inA.accountId).not.toBe(inB.accountId);
    const { first } = await a.newEvent("only-a", 5);
    await createBooking(inA, inA.accountId, {
      sessionId: first.sessionId,
      seats: 1,
      note: "",
    });
    expect(await listMyBookings(inA)).toHaveLength(1);
    expect(await listMyBookings(inB)).toHaveLength(0);
  });
});

describe("traces of the assistant", () => {
  const step = {
    kind: "customer" as const,
    position: 0,
    startedAt: new Date(),
    output: { text: "Hello" },
  };
  type Person = Awaited<ReturnType<Shop["customer"]>>;
  async function chat(person: Person, chatId = "chat") {
    const id = crypto.randomUUID();
    const { accountId } = person;
    await startRun(
      person,
      { accountId, chatId },
      { id, model: "test", release: "", startedAt: new Date() },
      [step],
    );
    const [{ conversationId }] = await withTenant(person, (tx) =>
      tx
        .select({ conversationId: agentRuns.conversationId })
        .from(agentRuns)
        .where(eq(agentRuns.id, id)),
    );
    return { id, conversationId };
  }

  test("only the store's owners read other people's", async () => {
    const [talker, nosy, elsewhere, helper] = await Promise.all([
      a.customer("talker"),
      a.customer("nosy"),
      b.customer("talker"),
      a.customer("reader"),
    ]);
    await setAccountRole(a.staff, helper.accountId, "staff");
    const { conversationId } = await chat(talker);
    const sees = async (tenant: Parameters<typeof getConversation>[0]) =>
      (await getConversation(tenant, conversationId)) !== null;
    expect(await sees(a.staff)).toBe(true);
    expect(await sees(talker)).toBe(true);
    expect(await sees(nosy)).toBe(false);
    expect(await sees(helper)).toBe(false);
    expect(await sees(b.staff)).toBe(false);
    expect(await sees(elsewhere)).toBe(false);
    expect(await sees({ storeId: a.storeId, userId: b.ownerId })).toBe(false);
    expect(await listConversations(nosy)).toEqual([]);
    expect(await listConversations(helper)).toEqual([]);
  });

  test("the same chat id from two people makes two conversations", async () => {
    const [one, two] = await Promise.all([
      a.customer("same1"),
      a.customer("same2"),
    ]);
    const first = await chat(one, "shared");
    const second = await chat(two, "shared");
    const again = await chat(one, "shared");
    expect(second.conversationId).not.toBe(first.conversationId);
    expect(again.conversationId).toBe(first.conversationId);
  });

  test("nobody writes in someone else's, not even staff", async () => {
    const [victim, forger] = await Promise.all([
      a.customer("victim"),
      a.customer("forger"),
    ]);
    const { id, conversationId } = await chat(victim);
    for (const intruder of [forger, a.staff]) {
      expect(await code(addStep(intruder, id, { ...step, position: 1 }))).toBe(
        "FORBIDDEN",
      );
      expect(
        await code(
          withTenant(intruder, (tx) =>
            tx.insert(agentRuns).values({
              storeId: a.storeId,
              conversationId,
              model: "test",
              startedAt: new Date(),
            }),
          ),
        ),
      ).toBe("FORBIDDEN");
      await endRun(intruder, id, { status: "failed", error: "ha" });
    }
    const [run] = (await getConversation(a.staff, conversationId))?.runs ?? [];
    expect(run).toMatchObject({ status: "running", error: "" });
    expect(run.steps).toHaveLength(1);
  });

  test("what's written stays written", async () => {
    const talker = await a.customer("rewriter");
    const { id, conversationId } = await chat(talker);
    await endRun(talker, id, { status: "answered", error: "" });
    // The run has ended, so it can't end differently or get more steps.
    await endRun(talker, id, { status: "failed", error: "changed my mind" });
    expect(await code(addStep(talker, id, { ...step, position: 1 }))).toBe(
      "FORBIDDEN",
    );
    for (const who of [talker, a.staff]) {
      for (const change of [
        sql`update agent_steps set output = null where run_id = ${id}`,
        sql`update agent_runs set model = 'other' where id = ${id}`,
        sql`update agent_conversations set chat_id = 'x' where id = ${conversationId}`,
        sql`delete from ${agentSteps} where run_id = ${id}`,
        sql`delete from ${agentRuns} where id = ${id}`,
        sql`delete from ${agentConversations} where id = ${conversationId}`,
      ]) {
        expect(await code(withTenant(who, (tx) => tx.execute(change)))).toBe(
          "FORBIDDEN",
        );
      }
    }
    const trace = await getConversation(a.staff, conversationId);
    expect(trace?.runs).toMatchObject([{ status: "answered", error: "" }]);
  }, 20_000);
});

// app_user gets every privilege on a new table, so one without row-level
// security would show each store's rows to all the others.
test("every table has row-level security", async () => {
  const { rows } = await owner.query(
    `select relname from pg_class
     where relnamespace = 'public'::regnamespace and relkind = 'r'
       and not relrowsecurity`,
  );
  expect(rows).toEqual([]);
});

describe("what customers can't do", () => {
  test("see drafts or manage events", async () => {
    const customer = await a.customer("curious");
    const eventId = await createEvent(
      a.staff,
      {
        ...details,
        title: "Draft",
        slug: `draft-${run}`,
        priceMinor: 0,
        status: "draft",
      },
      [],
    );
    expect(await getPublicEvent(a.storeId, `draft-${run}`)).toBeNull();
    const seen = await listEventsForStaff(customer);
    expect(seen.some((event) => event.id === eventId)).toBe(false);
    expect(
      await code(
        updateEvent(
          customer,
          eventId,
          { ...details, title: "x", slug: "x", priceMinor: 0 },
          [],
        ),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        createEvent(
          customer,
          { ...details, title: "x", slug: `x-${run}`, priceMinor: 0 },
          [],
        ),
      ),
    ).toBe("FORBIDDEN");
  });

  test("give themselves a role", async () => {
    const customer = await a.customer("climber");
    expect(
      await code(setAccountRole(customer, customer.accountId, "owner")),
    ).toBe("OWNER_ONLY");
    expect(
      await code(
        withTenant({ storeId: a.storeId, userId: user("fresh") }, (tx) =>
          tx.insert(storeAccounts).values({
            storeId: a.storeId,
            userId: user("fresh"),
            role: "owner",
          }),
        ),
      ),
    ).toBe("FORBIDDEN");
  });

  test("see, change or cancel someone else's booking", async () => {
    const [alice, mallory] = await Promise.all([
      a.customer("alice"),
      a.customer("mallory"),
    ]);
    const { first, second } = await a.newEvent("private", 5);
    const { id } = await createBooking(alice, alice.accountId, {
      sessionId: first.sessionId,
      seats: 1,
      note: "",
    });
    expect(await getMyBooking(mallory, { id })).toBeNull();
    expect(
      await code(
        cancelBooking(mallory, id, { reason: "", requestRefund: false }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        changeBooking(mallory, id, { sessionId: second.sessionId, seats: 1 }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        createBooking(mallory, alice.accountId, {
          sessionId: first.sessionId,
          seats: 1,
          note: "",
        }),
      ),
    ).toBe("FORBIDDEN");
  });

  test("accept, or mark as paid, their own booking", async () => {
    const customer = await a.customer("cheeky");
    const { first } = await a.newEvent("selfserve", 5);
    const { id } = await createBooking(customer, customer.accountId, {
      sessionId: first.sessionId,
      seats: 2,
      note: "",
    });
    expect(await code(resolveBooking(customer, id, "accept", ""))).toBe(
      "STATUS_NOT_ALLOWED",
    );
    expect(await code(resolveBooking(customer, id, "mark-paid", ""))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    // Even when they write the columns directly.
    await withTenant(customer, (tx) =>
      tx.update(bookings).set({ totalMinor: 0 }).where(eq(bookings.id, id)),
    );
    expect((await getMyBooking(customer, { id }))?.totalMinor).toBe(10000);
  });

  test("edit the seat count", async () => {
    const { first } = await a.newEvent("counter", 5);
    expect(
      await code(
        withTenant(a.staff, (tx) =>
          tx
            .update(eventSessions)
            .set({ seatsTaken: 0 })
            .where(eq(eventSessions.id, first.sessionId)),
        ),
      ),
    ).toBe("FORBIDDEN");
  });
});

describe("seats", () => {
  test("twelve people racing for five seats get exactly five", async () => {
    const { first } = await a.newEvent("race", 5);
    const people = await Promise.all(
      Array.from({ length: 12 }, (_, i) => a.customer(`racer${i}`)),
    );
    const results = await Promise.all(
      people.map((p) =>
        code(
          createBooking(p, p.accountId, {
            sessionId: first.sessionId,
            seats: 1,
            note: "",
          }),
        ),
      ),
    );
    expect(results.filter((r) => r === "no error")).toHaveLength(5);
    expect(
      results.filter((r) => r === "event_sessions_not_oversold"),
    ).toHaveLength(7);
    expect(await remaining(a, first.sessionId)).toBe(0);
  }, 30_000);

  test("moving, resizing and cancelling keep the count right", async () => {
    const customer = await a.customer("mover");
    const { first, second } = await a.newEvent("moves", 5);
    const { id } = await createBooking(customer, customer.accountId, {
      sessionId: first.sessionId,
      seats: 2,
      note: "",
    });
    await changeBooking(customer, id, {
      sessionId: second.sessionId,
      seats: 3,
    });
    expect(await remaining(a, first.sessionId)).toBe(5);
    expect(await remaining(a, second.sessionId)).toBe(2);
    expect((await getMyBooking(customer, { id }))?.totalMinor).toBe(15000);
    await cancelBooking(customer, id, { reason: "", requestRefund: false });
    expect(await remaining(a, second.sessionId)).toBe(5);
    expect(
      await code(
        changeBooking(customer, id, { sessionId: first.sessionId, seats: 1 }),
      ),
    ).toBe("BOOKING_CLOSED");
  }, 20_000);

  test("a rehearsal is refused like the real thing, and changes nothing", async () => {
    const customer = await a.customer("rehearser");
    const { first } = await a.newEvent("rehearsal", 2);
    const rehearse = (seats: number) =>
      createBooking({ ...customer, rehearse: true }, customer.accountId, {
        sessionId: first.sessionId,
        seats,
        note: "",
      });
    expect(await code(rehearse(3))).toBe("event_sessions_not_oversold");
    expect((await rehearse(2)).reference).toBeString();
    expect(await listMyBookings(customer)).toEqual([]);
    expect(await remaining(a, first.sessionId)).toBe(2);
  });

  test("people swapping sessions at the same time don't deadlock", async () => {
    const { first, second } = await a.newEvent("swap", 10);
    const sides = [first.sessionId, second.sessionId];
    const people = await Promise.all(
      Array.from({ length: 10 }, (_, i) => a.customer(`swapper${i}`)),
    );
    const booked = await Promise.all(
      people.map((p, i) =>
        createBooking(p, p.accountId, {
          sessionId: sides[i % 2],
          seats: 1,
          note: "",
        }),
      ),
    );
    for (let round = 1; round <= 6; round++) {
      const results = await Promise.all(
        people.map((p, i) =>
          code(
            changeBooking(p, booked[i].id, {
              sessionId: sides[(i + round) % 2],
              seats: 1,
            }),
          ),
        ),
      );
      expect(new Set(results)).toEqual(new Set(["no error"]));
    }
    expect(await remaining(a, first.sessionId)).toBe(5);
  }, 30_000);

  test("a session that has started can't be booked", async () => {
    const customer = await a.customer("late");
    const { first } = await a.newEvent("past", 5);
    await owner.query(
      "update event_sessions set starts_at = now() - interval '1 hour' where id = $1",
      [first.sessionId],
    );
    expect(
      await code(
        createBooking(customer, customer.accountId, {
          sessionId: first.sessionId,
          seats: 1,
          note: "",
        }),
      ),
    ).toBe("SESSION_STARTED");
  });
});

describe("back office", () => {
  test("a new event is saved with all of its sessions, or not at all", async () => {
    const values = { ...details, title: "First", priceMinor: 0 };
    const sessions = [24, 48].map((start) => ({
      startsAt: inHours(start),
      endsAt: inHours(start + 2),
      capacity: 8,
    }));
    const slugs = [`first-${run}`, `backwards-${run}`];
    const eventId = await createEvent(
      a.staff,
      { ...values, slug: slugs[0] },
      [],
      sessions,
    );
    expect(
      await code(
        createEvent(
          a.staff,
          { ...values, slug: slugs[1] },
          [],
          [sessions[0], { ...sessions[1], endsAt: inHours(47) }],
        ),
      ),
    ).toBe("event_sessions_ends_after_start");

    const saved = (await listEventsForStaff(a.staff)).filter((event) =>
      slugs.includes(event.slug),
    );
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe(eventId);
    expect(saved[0].sessions).toHaveLength(2);
    expect(saved[0].sessions).toMatchObject(sessions);
  });

  test("accept, pay, cancel, refund", async () => {
    const customer = await a.customer("payer");
    const { first, second } = await a.newEvent("paid", 5);
    const { id } = await createBooking(customer, customer.accountId, {
      sessionId: first.sessionId,
      seats: 1,
      note: "",
    });
    const state = async () => {
      const booking = await getMyBooking(customer, { id });
      return [booking?.status, booking?.paymentStatus];
    };
    expect(await state()).toEqual(["pending", "unpaid"]);
    await resolveBooking(a.staff, id, "accept", "");
    await resolveBooking(a.staff, id, "mark-paid", "");
    expect(await state()).toEqual(["confirmed", "paid"]);

    expect(
      await code(
        changeBooking(customer, id, { sessionId: first.sessionId, seats: 2 }),
      ),
    ).toBe("SEATS_LOCKED");
    await changeBooking(customer, id, {
      sessionId: second.sessionId,
      seats: 1,
    });
    expect(await state()).toEqual(["pending", "paid"]);

    expect(await code(requestRefund(customer, id, "please"))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    await cancelBooking(customer, id, { reason: "sick", requestRefund: false });
    await requestRefund(customer, id, "sick");
    expect(await state()).toEqual(["cancelled", "refund_requested"]);
    expect(
      (await listBookingsForStaff(a.staff, "refunds")).some((r) => r.id === id),
    ).toBe(true);
    await resolveBooking(a.staff, id, "refund", "");
    expect(await state()).toEqual(["cancelled", "refunded"]);
  }, 20_000);

  test("cancelling an event cancels its bookings and queues refunds", async () => {
    const [paid, unpaid] = await Promise.all([
      a.customer("ce1"),
      a.customer("ce2"),
    ]);
    const event = await a.newEvent("doomed", 5);
    const book = (who: typeof paid) =>
      createBooking(who, who.accountId, {
        sessionId: event.first.sessionId,
        seats: 1,
        note: "",
      });
    const [one, two] = await Promise.all([book(paid), book(unpaid)]);
    await resolveBooking(a.staff, one.id, "mark-paid", "");
    expect(await cancelEvent(a.staff, event.eventId, "Storm")).toBe(2);
    expect(await getMyBooking(paid, { id: one.id })).toMatchObject({
      status: "cancelled",
      paymentStatus: "refund_requested",
      cancelReason: "Storm",
    });
    expect(await getMyBooking(unpaid, { id: two.id })).toMatchObject({
      status: "cancelled",
      paymentStatus: "unpaid",
    });
    expect(await code(book(paid))).toBe("SESSION_UNAVAILABLE");
    expect(await code(deleteEvent(a.staff, event.eventId))).toBe(
      "bookings_session_fk",
    );
  }, 20_000);

  test("staff run the store, but only owners change roles", async () => {
    const helper = await a.customer("helper");
    await setAccountRole(a.staff, helper.accountId, "staff");
    await createHost(helper, { name: "Hired", title: "", bio: "" });
    expect((await listHosts(helper)).some((h) => h.name === "Hired")).toBe(
      true,
    );
    const other = await a.customer("other");
    expect(await code(setAccountRole(helper, other.accountId, "staff"))).toBe(
      "OWNER_ONLY",
    );
    const boss = (await listAccounts(a.staff)).find((r) => r.role === "owner");
    expect(await code(setAccountRole(a.staff, boss?.id ?? "", "staff"))).toBe(
      "LAST_OWNER",
    );
  }, 20_000);
});
