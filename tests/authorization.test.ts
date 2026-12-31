/**
 * Runs against a real Neon database (see setup.ts). It creates some throwaway stores
 * and deletes them afterwards.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, inArray, sql } from "drizzle-orm";
import { Client } from "pg";
import { joinStore, listAccounts, setAccountRole } from "@/data/accounts";
import { admitAssistant } from "@/data/assistant-usage";
import { listBookingActivity } from "@/data/booking-activity";
import {
  cancelBooking,
  cancelBookingsFrom,
  changeBooking,
  createBooking,
  createBookings,
  getMyBooking,
  listBookingsForStaff,
  listGroup,
  listMyBookings,
  requestRefund,
  resolveBooking,
} from "@/data/bookings";
import { inChat, latestChat } from "@/data/chats";
import { extendEndlessSeries } from "@/data/endless-series";
import {
  addAppointments,
  addSessions,
  cancelEvent,
  cancelSession,
  createEvent,
  deleteEvent,
  getAvailability,
  getEventForStaff,
  getPublicEvent,
  listEventsForStaff,
  type SeriesValues,
  updateEvent,
  updateSeries,
  updateSession,
} from "@/data/events";
import { createHost, listHosts } from "@/data/hosts";
import { claimOperatorInvitation } from "@/data/operator-invitations";
import { createStore } from "@/data/stores";
import {
  addStep,
  endRun,
  getConversation,
  getTraceStats,
  isOperator,
  listConversations,
  startRun,
} from "@/data/traces";
import { withPayments, withScheduler, withTenant } from "@/db/client";
import {
  type AgentName,
  agentConversations,
  agentMessages,
  agentRuns,
  agentSteps,
  bookingActivity,
  bookings,
  eventSeries,
  eventSessions,
  events,
  payments,
  shopifyApps,
  shopifyConnections,
  shopifyTokens,
  storeAccounts,
  stores,
} from "@/db/schema";
import { formatDate } from "@/lib/format";
import {
  bookableUntil,
  dateAt,
  datesUntil,
  mostDates,
  toRule,
} from "@/lib/repeat";
import { fromLocalInput, toLocalInput } from "@/lib/time";
import { fakeShopify, installFakeShopify } from "@/shopify/fake";

const run = crypto.randomUUID().slice(0, 8);
const user = (name: string) => `test_${run}_${name}`;
const hour = 60 * 60 * 1000;
const inHours = (hours: number) => new Date(Date.now() + hours * hour);

/** A series that's on every day, from some days from now on. */
const daily = (days: number, startTime: string) => ({
  ...toRule(toLocalInput(inHours(24 * days), "UTC").slice(0, 10), "day"),
  startTime,
  minutes: 60,
});

type Shop = Awaited<ReturnType<typeof openStore>>;
let a: Shop;
let b: Shop;
let sydney: Shop;
let owner: Client;

const details = {
  summary: "",
  description: "",
  location: "",
  status: "published" as const,
};

async function openStore(name: string, timezone = "UTC") {
  const ownerId = user(`${name}_owner`);
  const storeId = await createStore(ownerId, {
    slug: `test-${run}-${name}`,
    name,
    tagline: "",
    timezone,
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
      const [startsAt, endsAt] = [inHours(start), inHours(start + 1)];
      await addSessions(staff, eventId, { startsAt, endsAt, capacity });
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
  /** An event with one session that repeats, usually every day from tomorrow. */
  const newSeries = async (
    title: string,
    times: number,
    capacity: number,
    like: Partial<SeriesValues> = {},
  ) => {
    const slug = `${title}-${crypto.randomUUID().slice(0, 6)}`;
    const eventId = await createEvent(
      staff,
      { ...details, title, slug, priceMinor: 5000 },
      [],
      [{ ...daily(1, "19:00"), capacity, times, ...like }],
    );
    const sessions = (await getAvailability(as(null))).filter(
      (s) => s.eventId === eventId,
    );
    return { eventId, sessions, ids: sessions.map((s) => s.sessionId) };
  };
  /**
   * An event's sessions as staff see them. Checks what always has to be true: the
   * upcoming ones that follow a series are where it says, in a row without gaps.
   */
  const sessionsOf = async (eventId: string) => {
    const event = await getEventForStaff(staff, eventId);
    const sessions = event?.sessions ?? [];
    const ends = new Map<string, number>();
    for (const { series, seriesIndex, ...session } of sessions) {
      if (!series || !seriesIndex) continue;
      ends.set(series.id, Math.max(ends.get(series.id) ?? 0, seriesIndex));
      expect(seriesIndex).toBeLessThanOrEqual(series.times);
      if (session.detached || session.status === "cancelled") continue;
      if (session.startsAt < new Date()) continue;
      const start = `${dateAt(series, seriesIndex)}T${series.startTime}`;
      expect(session.startsAt).toEqual(fromLocalInput(start, timezone));
      const minutes = (+session.endsAt - +session.startsAt) / 60_000;
      expect([minutes, session.capacity]).toEqual([
        series.minutes,
        series.capacity,
      ]);
    }
    for (const { series } of sessions) {
      if (series) expect(ends.get(series.id)).toBe(series.times);
    }
    return sessions;
  };
  return {
    storeId,
    ownerId,
    staff,
    as,
    newEvent,
    newSeries,
    sessionsOf,
    customer,
  };
}

const remaining = async (shop: Shop, sessionId: string) =>
  (await getAvailability(shop.as(null))).find((s) => s.sessionId === sessionId)
    ?.remaining;

const code = async (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error) => error.code ?? error,
  );

/** For a test that needs a store to itself. */
const others: Shop[] = [];
async function openStoreFor(name: string) {
  const shop = await openStore(name);
  others.push(shop);
  return shop;
}

beforeAll(async () => {
  owner = new Client({
    connectionString: process.env.DATABASE_URL_UNPOOLED?.replace(
      "sslmode=require",
      "sslmode=verify-full",
    ),
  });
  await owner.connect();
  [a, b, sydney] = await Promise.all([
    openStore("a"),
    openStore("b"),
    openStore("sydney", "Australia/Sydney"),
  ]);
});

afterAll(async () => {
  const ids = [a, b, sydney, ...others]
    .map((shop) => shop?.storeId)
    .filter(Boolean);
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

describe("traces of the assistants", () => {
  const step = {
    kind: "customer" as const,
    position: 0,
    startedAt: new Date(),
    output: { text: "Hello" },
  };
  type Person = Awaited<ReturnType<Shop["customer"]>>;
  async function chat(
    person: Pick<Person, "storeId" | "userId" | "accountId">,
    chatId = "chat",
    agent: AgentName = "support",
  ) {
    const id = crypto.randomUUID();
    const { accountId } = person;
    await startRun(
      person,
      { accountId, agent, chatId },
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

  test("only a matching verified identity can consume a live operator invitation once", async () => {
    const userId = user("invite");
    const tenant = { userId, storeId: null };
    const email = `${userId}@example.test`;
    const claim = (address = email, status = "verified", id = userId) =>
      claimOperatorInvitation(userId, {
        id,
        primaryEmailAddress: {
          emailAddress: address,
          verification: { status },
        },
      });
    const revoke = () =>
      owner.query("delete from app.platform_operators where user_id = $1", [
        userId,
      ]);
    await owner.query(
      "insert into app.operator_invitations(email, expires_at) values ($1, now() - interval '1 day')",
      [email],
    );
    try {
      await claim();
      expect(await isOperator(tenant)).toBe(false);
      await owner.query(
        "update app.operator_invitations set expires_at = default where email = $1",
        [email],
      );
      for (const query of [
        sql`select * from app.operator_invitations`,
        sql`insert into app.operator_invitations(email) values ('fake@example.test')`,
        sql`select app.claim_operator_invitation(${email})`,
      ]) {
        expect(await code(withTenant(tenant, (tx) => tx.execute(query)))).toBe(
          "FORBIDDEN",
        );
      }
      await claim(email, "unverified");
      await claim(email, "verified", user("someone_else"));
      await claim("other@example.test");
      expect(await isOperator(tenant)).toBe(false);
      await claim(email.toUpperCase());
      expect(await isOperator(tenant)).toBe(true);
      await revoke();
      await claim();
      expect(await isOperator(tenant)).toBe(false);
    } finally {
      await revoke();
      await owner.query(
        "delete from app.operator_invitations where email = $1",
        [email],
      );
    }
  });

  test("booking receipts follow the exact step, account and store, even after a timeout", async () => {
    const guest = await a.customer("receipt");
    const { first, second } = await a.newEvent("receipt", 8);
    const { id } = await chat(guest);
    const stepId = crypto.randomUUID();
    const tenant = {
      ...guest,
      bookingSource: "support" as const,
      bookingStep: stepId,
    };
    const values = {
      sessionIds: [first.sessionId, second.sessionId],
      seats: 1,
      note: "",
    };
    const operator = { storeId: a.storeId, userId: "test-operator" };
    const read = (
      who: { storeId: string | null; userId: string },
      key = stepId,
    ) =>
      withTenant(
        who,
        async (tx) =>
          (
            await tx.execute(
              sql`select app.booking_outcome(${key}) as statuses`,
            )
          ).rows[0].statuses,
      );
    await addStep(guest, id, {
      id: stepId,
      kind: "tool",
      tool: "bookSeats",
      position: 1,
      status: "failed",
      startedAt: new Date(),
    });
    await createBookings(
      { ...tenant, rehearse: true },
      guest.accountId,
      values,
    );
    expect(await read(operator)).toBeNull();
    const other = await a.customer("other-receipt");
    await createBookings({ ...tenant, ...other }, other.accountId, values);
    expect(await read(operator)).toBeNull();
    const [made] = await createBookings(tenant, guest.accountId, values);
    expect(await read(guest)).toBeNull();
    expect(await read(a.staff)).toBeNull();
    expect(await read({ ...operator, storeId: b.storeId })).toBeNull();
    expect(await read(operator, crypto.randomUUID())).toBeNull();
    expect(await read(operator)).toEqual(["pending", "pending"]);
    await cancelBooking(guest, made.id, { reason: "", requestRefund: false });
    expect(await read({ ...operator, storeId: null })).toEqual([
      "pending",
      "cancelled",
    ]);
  });

  test("only platform operators read other people's traces", async () => {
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
    expect(await sees(a.staff)).toBe(false);
    const operator = { storeId: null, userId: "test-operator" };
    expect(await isOperator(operator)).toBe(true);
    expect(await isOperator(a.staff)).toBe(false);
    expect(await isOperator({ userId: null, storeId: null })).toBe(false);
    expect(await sees(operator)).toBe(true);
    expect(await sees({ ...operator, storeId: b.storeId })).toBe(false);
    expect(await sees({ storeId: null, userId: a.ownerId })).toBe(false);
    const other = await chat(elsewhere);
    expect(
      (await getTraceStats(operator, 7)).conversations,
    ).toBeGreaterThanOrEqual(2);
    const global = await listConversations(operator, {
      search: "Hello",
      limit: 100,
    });
    for (const id of [conversationId, other.conversationId]) {
      expect(global.some((c) => c.id === id)).toBe(true);
      expect((await getConversation(operator, id))?.runs[0].steps).toHaveLength(
        1,
      );
    }
    expect(
      await code(
        withTenant(a.staff, (tx) =>
          tx.execute(
            sql`insert into app.platform_operators values ('intruder')`,
          ),
        ),
      ),
    ).toBe("FORBIDDEN");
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

  test("only staff talk to the staff's assistant", async () => {
    const [customer, helper, colleague] = await Promise.all([
      a.customer("curious"),
      a.customer("planner"),
      a.customer("colleague"),
    ]);
    await Promise.all(
      [helper, colleague].map(({ accountId }) =>
        setAccountRole(a.staff, accountId, "staff"),
      ),
    );
    expect(await code(chat(customer, "plan", "event"))).toBe("FORBIDDEN");
    const { conversationId } = await chat(helper, "plan", "event");
    const reads = async (tenant: Parameters<typeof getConversation>[0]) =>
      (await getConversation(tenant, conversationId))?.agent;
    expect(await reads(a.staff)).toBeUndefined();
    expect(await reads(helper)).toBe("event");
    expect(await reads(colleague)).toBeUndefined();
    expect(await reads(customer)).toBeUndefined();
  });

  test("the same chat id with two assistants makes two conversations", async () => {
    const helper = await a.customer("both");
    await setAccountRole(a.staff, helper.accountId, "staff");
    const booking = await chat(helper, "shared");
    const planning = await chat(helper, "shared", "event");
    expect(planning.conversationId).not.toBe(booking.conversationId);
  });

  test("nobody writes in someone else's, not even staff", async () => {
    const [victim, forger] = await Promise.all([
      a.customer("victim"),
      a.customer("forger"),
    ]);
    const { id, conversationId } = await chat(victim);
    for (const intruder of [
      forger,
      a.staff,
      { storeId: a.storeId, userId: "test-operator" },
    ]) {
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
    const [run] =
      (
        await getConversation(
          { storeId: null, userId: "test-operator" },
          conversationId,
        )
      )?.runs ?? [];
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
    const trace = await getConversation(
      { storeId: null, userId: "test-operator" },
      conversationId,
    );
    expect(trace?.runs).toMatchObject([{ status: "answered", error: "" }]);
  }, 20_000);
});

describe("saved chats", () => {
  type Person = Awaited<ReturnType<Shop["customer"]>>;
  const ownerOf = (person: Person, agent: AgentName = "support") => ({
    tenant: person,
    accountId: person.accountId,
    agent,
  });
  const said = (text: string) => ({
    turn: 0,
    role: "user" as const,
    content: {
      id: "one",
      role: "user" as const,
      parts: [{ type: "text" as const, text }],
    },
    savedAt: new Date(),
  });
  const write = (person: Person, text: string, agent?: AgentName) =>
    inChat(ownerOf(person, agent), "chat", (chat) => chat.save(said(text)));
  const textsFor = async (tenant: { storeId: string; userId: string }) =>
    JSON.stringify(
      await withTenant(tenant, (tx) => tx.select().from(agentMessages)),
    );

  test("only the person in it reads one, not even the owner", async () => {
    const [talker, nosy, elsewhere] = await Promise.all([
      a.customer("chatter"),
      a.customer("listener"),
      b.customer("chatter"),
    ]);
    await write(talker, "I'm allergic to peanuts");
    expect(await textsFor(talker)).toContain("peanuts");
    for (const other of [
      nosy,
      a.staff,
      b.staff,
      elsewhere,
      { storeId: a.storeId, userId: "test-operator" },
    ]) {
      expect(await textsFor(other)).not.toContain("peanuts");
    }
    // Asking for it by name doesn't help either.
    for (const other of [nosy, { ...talker, ...a.staff }]) {
      expect(
        await latestChat({ ...ownerOf(talker), tenant: other }),
      ).toBeNull();
    }
  });

  test("nobody writes in someone else's, or clears it", async () => {
    const [talker, forger] = await Promise.all([
      a.customer("chatter2"),
      a.customer("forger2"),
    ]);
    await write(talker, "Hello");
    const [{ conversationId }] = await withTenant(talker, (tx) =>
      tx.select().from(agentMessages),
    );
    for (const intruder of [
      forger,
      a.staff,
      { storeId: a.storeId, userId: "test-operator" },
    ]) {
      const { storeId } = a;
      const forged = { ...said("Refund me"), storeId, conversationId, turn: 1 };
      expect(
        await code(
          withTenant(intruder, (tx) => tx.insert(agentMessages).values(forged)),
        ),
      ).toBe("FORBIDDEN");
      await withTenant(intruder, (tx) =>
        tx.update(agentMessages).set({ savedAt: new Date(0) }),
      );
      await withTenant(intruder, (tx) => tx.delete(agentMessages));
    }
    const chat = await latestChat(ownerOf(talker));
    expect(chat?.saved).toMatchObject([{ content: { id: "one" } }]);
    expect(chat?.saved[0].savedAt.getTime()).toBeGreaterThan(0);
  });

  test("a message stays where it was written", async () => {
    const talker = await a.customer("mover");
    await write(talker, "Hello");
    for (const change of [
      sql`update agent_messages set turn = 5`,
      sql`update agent_messages set role = 'assistant'`,
      sql`update agent_messages set conversation_id = gen_random_uuid()`,
    ]) {
      expect(await code(withTenant(talker, (tx) => tx.execute(change)))).toBe(
        "FORBIDDEN",
      );
    }
  });

  test("someone who isn't staff anymore can't read what they asked as staff", async () => {
    const helper = await a.customer("helper3");
    expect(await code(write(helper, "Numbers?", "event"))).toBe("FORBIDDEN");
    await setAccountRole(a.staff, helper.accountId, "staff");
    await write(helper, "Can I book?");
    await write(helper, "What did March bring in?", "event");
    expect(await textsFor(helper)).toContain("March");
    await setAccountRole(a.staff, helper.accountId, "customer");
    expect(await textsFor(helper)).toContain("Can I book?");
    expect(await textsFor(helper)).not.toContain("March");
    expect(await latestChat(ownerOf(helper, "event"))).toBeNull();
  });

  test("the jobs can't read them", async () => {
    for (const as of [
      withScheduler,
      <T>(read: Parameters<typeof withPayments<T>>[1]) =>
        withPayments(a.storeId, read),
    ]) {
      for (const column of ["content", "role", "store_id"]) {
        const read = sql`select ${sql.identifier(column)} from agent_messages`;
        expect(await code(as((tx) => tx.execute(read)))).toBe("FORBIDDEN");
      }
      expect(await code(as((tx) => tx.select().from(agentConversations)))).toBe(
        "FORBIDDEN",
      );
    }
  });

  test("a job can only delete one that nobody wrote in for 90 days", async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    const leftOf = async (name: string, ...ages: number[]) => {
      const talker = await a.customer(name);
      await inChat(ownerOf(talker), "chat", async (chat) => {
        for (const [turn, age] of ages.entries()) {
          await chat.save({ ...said("Hello"), turn, savedAt: daysAgo(age) });
        }
      });
      const [{ conversationId }] = await withTenant(talker, (tx) =>
        tx.select().from(agentMessages),
      );
      await withScheduler((tx) =>
        tx
          .delete(agentMessages)
          .where(eq(agentMessages.conversationId, conversationId)),
      );
      return (await latestChat(ownerOf(talker)))?.saved.length ?? 0;
    };
    expect(await leftOf("long-gone", 200, 91)).toBe(0);
    expect(await leftOf("nearly-gone", 89)).toBe(1);
    // Not even its beginning, which is old enough.
    expect(await leftOf("came-back", 200, 91, 89)).toBe(3);
  });

  test("a job can't change one, or write in it", async () => {
    const talker = await a.customer("left-alone");
    await write(talker, "Hello");
    const [{ conversationId }] = await withTenant(talker, (tx) =>
      tx.select().from(agentMessages),
    );
    const { storeId } = a;
    const forged = { ...said("Refund me"), storeId, conversationId, turn: 1 };
    for (const attempt of [
      withScheduler((tx) => tx.insert(agentMessages).values(forged)),
      withScheduler((tx) =>
        tx.update(agentMessages).set({ savedAt: new Date(0) }),
      ),
    ]) {
      expect(await code(attempt)).toBe("FORBIDDEN");
    }
  });
});

describe("an event that goes back to being a draft", () => {
  const asDraft = (shop: Shop, eventId: string, slug: string) =>
    updateEvent(
      shop.staff,
      eventId,
      {
        ...details,
        title: "Unlisted",
        slug,
        priceMinor: 5000,
        status: "draft",
      },
      [],
    );
  const seenBy = async (tenant: { storeId: string; userId: string | null }) =>
    withTenant(tenant, async (tx) => ({
      events: (await tx.select({ id: events.id }).from(events)).map(
        (e) => e.id,
      ),
      sessions: (
        await tx.select({ id: eventSessions.id }).from(eventSessions)
      ).map((s) => s.id),
    }));

  test("is still there for who booked it, and for nobody else", async () => {
    const [guest, other] = await Promise.all([
      a.customer("unlisted_guest"),
      a.customer("unlisted_other"),
    ]);
    const { eventId, slug, first } = await a.newEvent("unlisted", 5);
    const { id } = await createBooking(guest, guest.accountId, {
      sessionId: first.sessionId,
      seats: 2,
      note: "",
    });
    await asDraft(a, eventId, slug);

    expect(await listMyBookings(guest)).toMatchObject([
      { id, eventTitle: "Unlisted", eventStatus: "draft" },
    ]);
    expect(await getMyBooking(guest, { id })).toMatchObject({ id, seats: 2 });
    expect((await seenBy(guest)).events).toContain(eventId);

    expect(await getPublicEvent(a.storeId, slug)).toBeNull();
    for (const who of [other, a.as(null), b.staff, b.as(guest.userId)]) {
      const seen = await seenBy(who);
      expect(seen.events).not.toContain(eventId);
      expect(seen.sessions).not.toContain(first.sessionId);
    }
  });

  test("can't be booked, not even by who booked it before", async () => {
    const guest = await a.customer("unlisted_again");
    const { eventId, slug, first, second } = await a.newEvent("closed", 5);
    const { id } = await createBooking(guest, guest.accountId, {
      sessionId: first.sessionId,
      seats: 1,
      note: "",
    });
    await asDraft(a, eventId, slug);
    const again = { sessionId: second.sessionId, seats: 1 };
    expect(
      await code(createBooking(guest, guest.accountId, { ...again, note: "" })),
    ).toBe("SESSION_UNAVAILABLE");
    expect(await code(changeBooking(guest, id, again))).toBe(
      "SESSION_UNAVAILABLE",
    );
    expect(await getAvailability(guest)).not.toContainEqual(
      expect.objectContaining({ eventId }),
    );
  });

  test("lets them cancel and ask for their money, and see that they did", async () => {
    const guest = await a.customer("unlisted_leaves");
    const { eventId, slug, first } = await a.newEvent("leaving", 5);
    const { id } = await createBooking(guest, guest.accountId, {
      sessionId: first.sessionId,
      seats: 1,
      note: "",
    });
    await resolveBooking(a.staff, id, "mark-paid", "");
    await asDraft(a, eventId, slug);
    await cancelBooking(guest, id, { reason: "", requestRefund: true });
    expect(await getMyBooking(guest, { id })).toMatchObject({
      status: "cancelled",
      paymentStatus: "refund_requested",
    });
  });

  test("doesn't let them change it", async () => {
    const guest = await a.customer("unlisted_editor");
    const { eventId, slug, first } = await a.newEvent("untouched", 5);
    await createBooking(guest, guest.accountId, {
      sessionId: first.sessionId,
      seats: 1,
      note: "",
    });
    await asDraft(a, eventId, slug);
    expect(
      await code(
        updateEvent(
          guest,
          eventId,
          { ...details, title: "Mine", slug, priceMinor: 0 },
          [],
        ),
      ),
    ).toBe("NOT_FOUND");
  });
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

test("booking history follows committed changes, is staff-only and cannot be rewritten", async () => {
  const guest = await a.customer("activity");
  const { first, second } = await a.newEvent("activity", 10);
  const { id } = await createBooking(guest, guest.accountId, {
    sessionId: first.sessionId,
    seats: 1,
    note: "private text",
  });
  const read = () => listBookingActivity(a.staff, [id]);
  const move = { sessionId: second.sessionId, seats: 2 };
  await changeBooking({ ...guest, rehearse: true }, id, move);
  expect(await read()).toHaveLength(1);
  await changeBooking({ ...guest, bookingSource: "mcp" }, id, move);
  await updateSession(a.staff, second.sessionId, {
    startsAt: inHours(50),
    endsAt: inHours(52),
    capacity: 10,
  });
  await resolveBooking(a.staff, id, "accept", "");
  await resolveBooking(a.staff, id, "mark-paid", "");
  await cancelBooking(guest, id, {
    reason: "changed plans",
    requestRefund: true,
  });
  await resolveBooking(a.staff, id, "refund", "");
  const history = await read();
  expect(history).toMatchObject([
    { source: "staff", changes: { payment: "refunded" } },
    {
      source: "customer",
      changes: { status: "cancelled", payment: "refund_requested" },
    },
    { source: "staff", changes: { payment: "paid" } },
    { source: "staff", changes: { status: "confirmed" } },
    {
      source: "staff",
      changes: {
        previousStart: expect.any(String),
        start: expect.any(String),
        previousEnd: expect.any(String),
        end: expect.any(String),
      },
    },
    {
      source: "mcp",
      changes: {
        previousSeats: 1,
        seats: 2,
        previousStart: expect.any(String),
        start: expect.any(String),
      },
    },
    {
      source: "customer",
      name: "activity",
      changes: { created: true, seats: 1 },
    },
  ]);
  expect(JSON.stringify(history)).not.toContain("private text");
  expect(JSON.stringify(history)).not.toContain("changed plans");
  for (const tenant of [guest, a.as(null), b.staff]) {
    expect(
      await withTenant(tenant, (tx) =>
        tx
          .select()
          .from(bookingActivity)
          .where(eq(bookingActivity.bookingId, id)),
      ),
    ).toEqual([]);
  }
  const target = eq(bookingActivity.bookingId, id);
  await expect(
    withTenant(a.staff, (tx) =>
      tx.insert(bookingActivity).values({
        bookingId: id,
        storeId: a.storeId,
        source: "staff",
        changes: { created: true },
      }),
    ),
  ).rejects.toThrow();
  await expect(
    withTenant(a.staff, (tx) =>
      tx.update(bookingActivity).set({ source: "customer" }).where(target),
    ),
  ).rejects.toThrow();
  await expect(
    withTenant(a.staff, (tx) => tx.delete(bookingActivity).where(target)),
  ).rejects.toThrow();
  expect(await read()).toEqual(history);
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

describe("sessions that repeat", () => {
  test("share a series, which a single session doesn't have", async () => {
    const { sessions } = await a.newSeries("series", 3, 5);
    expect(sessions).toHaveLength(3);
    expect(sessions[0].seriesId).toBeString();
    expect(new Set(sessions.map((s) => s.seriesId)).size).toBe(1);
    const { first } = await a.newEvent("no-series", 5);
    expect(first.seriesId).toBeNull();
  });

  test("are booked together, as a booking for each date", async () => {
    const customer = await a.customer("regular");
    const { ids } = await a.newSeries("regular", 4, 5);
    const made = await createBookings(customer, customer.accountId, {
      sessionIds: [ids[2], ids[0], ids[1], ids[0]],
      seats: 2,
      note: "Window",
    });
    expect(made).toHaveLength(3);
    const booking = await getMyBooking(customer, { id: made[0].id });
    expect(booking).toMatchObject({ sessionId: ids[0], totalMinor: 10000 });
    if (!booking) return;
    const group = await listGroup(customer, booking);
    expect(group.map((b) => b.sessionId)).toEqual(ids.slice(0, 3));
    expect(await remaining(a, ids[2])).toBe(3);
    expect(await remaining(a, ids[3])).toBe(5);
  });

  test("are booked on every date or on none, and say which is in the way", async () => {
    const [customer, other] = await Promise.all([
      a.customer("unlucky"),
      a.customer("earlier"),
    ]);
    const { ids, sessions } = await a.newSeries("full", 3, 2);
    await createBooking(other, other.accountId, {
      sessionId: ids[1],
      seats: 1,
      note: "",
    });
    const error = await createBookings(customer, customer.accountId, {
      sessionIds: ids,
      seats: 2,
      note: "",
    }).catch((error) => error);
    expect(error.code).toBe("event_sessions_not_oversold");
    expect(error.message).toStartWith(formatDate(sessions[1].startsAt, "UTC"));
    expect(await listMyBookings(customer)).toEqual([]);
    expect(await remaining(a, ids[0])).toBe(2);
  });

  test("can't be booked together with another event's", async () => {
    const customer = await a.customer("mixer");
    const [one, two, theirs] = await Promise.all([
      a.newSeries("one", 2, 5),
      a.newSeries("two", 2, 5),
      b.newSeries("three", 2, 5),
    ]);
    for (const other of [two, theirs]) {
      const sessionIds = [one.ids[0], other.ids[0]];
      expect(
        await code(
          createBookings(customer, customer.accountId, {
            sessionIds,
            seats: 1,
            note: "",
          }),
        ),
      ).toBe("SESSION_NOT_FOUND");
    }
    expect(await listMyBookings(customer)).toEqual([]);
  });

  test("people who want the same dates don't wait for each other forever", async () => {
    const { ids } = await a.newSeries("popular", 5, 20);
    const people = await Promise.all(
      Array.from({ length: 10 }, (_, i) => a.customer(`popular${i}`)),
    );
    const book = await Promise.all(
      people.map((p, i) =>
        code(
          createBookings(p, p.accountId, {
            sessionIds: i % 2 ? ids : ids.toReversed(),
            seats: 1,
            note: "",
          }),
        ),
      ),
    );
    expect(new Set(book)).toEqual(new Set(["no error"]));
    for (const id of ids) expect(await remaining(a, id)).toBe(10);
  }, 30_000);

  test("a customer cancels a date and the later ones, not the earlier", async () => {
    const [customer, other] = await Promise.all([
      a.customer("quitter"),
      a.customer("stayer"),
    ]);
    const { ids } = await a.newSeries("quit", 4, 5);
    const values = { sessionIds: ids, seats: 1, note: "" };
    const mine = await createBookings(customer, customer.accountId, values);
    await createBookings(other, other.accountId, values);
    await resolveBooking(a.staff, mine[2].id, "mark-paid", "");
    const answer = { reason: "Moving", requestRefund: true };
    expect(await code(cancelBookingsFrom(other, mine[1].id, answer))).toBe(
      "NOT_FOUND",
    );
    expect(await cancelBookingsFrom(customer, mine[1].id, answer)).toBe(3);
    const states = (await listMyBookings(customer)).map((booking) => [
      booking.status,
      booking.paymentStatus,
      booking.refundReason,
    ]);
    expect(states).toEqual([
      ["pending", "unpaid", ""],
      ["cancelled", "unpaid", ""],
      ["cancelled", "refund_requested", "Moving"],
      ["cancelled", "unpaid", ""],
    ]);
    expect(await remaining(a, ids[0])).toBe(3);
    expect(await remaining(a, ids[3])).toBe(4);
  }, 20_000);

  test("staff decide about later dates in the same state", async () => {
    const customer = await a.customer("grouped");
    const { ids } = await a.newSeries("grouped", 4, 5);
    const values = { sessionIds: ids, seats: 1, note: "" };
    const made = await createBookings(customer, customer.accountId, values);
    const again = await createBookings(customer, customer.accountId, values);
    await resolveBooking(a.staff, made[2].id, "decline", "Private event");
    expect(await resolveBooking(a.staff, made[1].id, "accept", "", true)).toBe(
      2,
    );
    const statuses = async (id: string) => {
      const booking = await getMyBooking(customer, { id });
      return (booking ? await listGroup(customer, booking) : []).map(
        ({ status }) => status,
      );
    };
    expect(await statuses(made[0].id)).toEqual([
      "pending",
      "confirmed",
      "rejected",
      "confirmed",
    ]);
    expect(new Set(await statuses(again[0].id))).toEqual(new Set(["pending"]));
    expect(
      await code(resolveBooking(customer, made[0].id, "accept", "", true)),
    ).toBe("STATUS_NOT_ALLOWED");
  }, 20_000);

  test("nobody can put a booking in someone else's group", async () => {
    const [alice, mallory] = await Promise.all([
      a.customer("grouper"),
      a.customer("joiner"),
    ]);
    const { ids } = await a.newSeries("joined", 2, 5);
    const values = { sessionIds: ids, seats: 1, note: "" };
    const made = await createBookings(alice, alice.accountId, values);
    const group = (await getMyBooking(alice, { id: made[0].id }))?.groupId;
    const own = await createBookings(mallory, mallory.accountId, values);
    expect(
      await code(
        withTenant(mallory, (tx) =>
          tx
            .update(bookings)
            .set({ groupId: group })
            .where(eq(bookings.id, own[1].id)),
        ),
      ),
    ).toBe("FORBIDDEN");
    // A new booking can name any group, so deciding about one ignores strangers.
    await withTenant(mallory, (tx) =>
      tx.insert(bookings).values({
        storeId: a.storeId,
        accountId: mallory.accountId,
        sessionId: ids[1],
        seats: 1,
        groupId: group,
      }),
    );
    expect(await resolveBooking(a.staff, made[0].id, "accept", "", true)).toBe(
      2,
    );
    expect(
      (await listMyBookings(mallory)).every((b) => b.status === "pending"),
    ).toBe(true);
  });

  test("appointment batches reject overlaps and allow adjacent slots", async () => {
    const { eventId } = await a.newSeries("appointments", 2, 5);
    const first = {
      startsAt: inHours(1000),
      endsAt: inHours(1001),
      capacity: 1,
    };
    await addAppointments(a.staff, eventId, first, 2);
    expect(
      await code(
        addAppointments(
          a.staff,
          eventId,
          { ...first, startsAt: first.endsAt, endsAt: inHours(1002) },
          1,
        ),
      ),
    ).toBe("SLOT_CONFLICT");
  });

  test("staff cancel a session and the later ones, with their bookings", async () => {
    const customer = await a.customer("dropped");
    const { eventId, ids } = await a.newSeries("ending", 4, 5);
    const later = { startsAt: inHours(200), endsAt: inHours(201), capacity: 5 };
    await addSessions(a.staff, eventId, later);
    await createBookings(customer, customer.accountId, {
      sessionIds: ids,
      seats: 1,
      note: "",
    });
    const answer = { reason: "Closed", later: true };
    expect(await code(cancelSession(customer, ids[1], answer))).toBe(
      "NOT_FOUND",
    );
    expect(await cancelSession(a.staff, ids[1], answer)).toEqual({
      sessions: 3,
      bookings: 3,
    });
    const left = (await getAvailability(a.as(null))).filter(
      (s) => s.eventId === eventId,
    );
    expect(left.map((s) => s.startsAt)).toEqual([
      expect.any(Date),
      later.startsAt,
    ]);
    expect(left[0].sessionId).toBe(ids[0]);
  }, 20_000);
});

describe("changing a series", () => {
  const atTime = (session: { startsAt: Date }) =>
    toLocalInput(session.startsAt, "UTC").slice(11);
  const onDay = (session: { startsAt: Date }) =>
    toLocalInput(session.startsAt, "UTC").slice(0, 10);
  const places = (sessions: { seriesIndex: number | null }[]) =>
    sessions.map((s) => s.seriesIndex);

  test("one session on its own is detached, until it's put back", async () => {
    const { eventId, ids } = await a.newSeries("alone", 3, 5);
    const [, second] = await a.sessionsOf(eventId);
    const usual = {
      startsAt: second.startsAt,
      endsAt: second.endsAt,
      capacity: 5,
    };
    const detached = async () =>
      (await a.sessionsOf(eventId)).map((s) => s.detached);

    await updateSession(a.staff, ids[1], usual);
    expect(await detached()).toEqual([false, false, false]);
    await updateSession(a.staff, ids[1], { ...usual, capacity: 8 });
    expect(await detached()).toEqual([false, true, false]);
    const [, changed] = await a.sessionsOf(eventId);
    expect(changed).toMatchObject({
      seriesId: second.seriesId,
      seriesIndex: 2,
      capacity: 8,
    });
    await updateSession(a.staff, ids[1], usual);
    expect(await detached()).toEqual([false, false, false]);
  });

  test("bookings move along, but not with cancelled and detached ones", async () => {
    const customer = await a.customer("mover");
    const { eventId, ids } = await a.newSeries("moving", 5, 5);
    const made = await createBookings(customer, customer.accountId, {
      sessionIds: ids,
      seats: 2,
      note: "",
    });
    await resolveBooking(a.staff, made[0].id, "accept", "");
    const old = await a.sessionsOf(eventId);
    const alone = { startsAt: inHours(75), endsAt: inHours(76), capacity: 5 };
    await updateSession(a.staff, ids[2], alone);
    await cancelSession(a.staff, ids[3], { reason: "", later: false });

    expect(
      await updateSeries(a.staff, ids[0], {
        ...daily(1, "18:30"),
        minutes: 90,
        capacity: 4,
        times: 5,
        planned: 5,
      }),
    ).toEqual({ saved: 3, added: 0, movedBookings: 3 });
    const now = await a.sessionsOf(eventId);
    expect(now.map((s) => s.id)).toEqual(ids);
    expect(places(now)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(now.map((s) => s.seriesId)).size).toBe(1);
    expect([now[0], now[1], now[4]].map(atTime)).toEqual(
      Array(3).fill("18:30"),
    );
    expect(now[2]).toMatchObject(alone);
    expect(now[3].startsAt).toEqual(old[3].startsAt);

    const booking = await getMyBooking(customer, { id: made[0].id });
    expect(booking).toMatchObject({
      sessionId: ids[0],
      startsAt: now[0].startsAt,
      status: "confirmed",
      seats: 2,
    });
    expect(await remaining(a, ids[0])).toBe(2);
  }, 20_000);

  test("another time halfway leaves the earlier ones, and every place", async () => {
    const { eventId, ids } = await a.newSeries("halfway", 5, 5);
    const change = {
      ...daily(3, "09:00"),
      capacity: 5,
      times: 3,
      planned: 3,
    };
    await updateSeries(a.staff, ids[2], change);
    const now = await a.sessionsOf(eventId);
    expect(now.map(atTime)).toEqual([
      "19:00",
      "19:00",
      "09:00",
      "09:00",
      "09:00",
    ]);
    expect(places(now)).toEqual([1, 2, 3, 4, 5]);
    expect(now.map((s) => s.series?.times)).toEqual([2, 2, 5, 5, 5]);
    // The first ones are a series of their own, and change without the others.
    await updateSeries(a.staff, ids[0], {
      ...daily(1, "12:00"),
      capacity: 5,
      times: 2,
      planned: 2,
    });
    expect((await a.sessionsOf(eventId)).map(atTime)).toEqual([
      "12:00",
      "12:00",
      "09:00",
      "09:00",
      "09:00",
    ]);
  }, 20_000);

  test("another rule halfway starts a new series, with the bookings", async () => {
    const customer = await a.customer("rerouted");
    const { eventId, ids } = await a.newSeries("rerouted", 6, 5);
    const made = await createBookings(customer, customer.accountId, {
      sessionIds: [ids[1], ids[5]],
      seats: 1,
      note: "",
    });
    await cancelSession(a.staff, ids[3], { reason: "", later: false });
    const firstDate = daily(10, "19:00").firstDate;
    const weekly = toRule(firstDate, "week");
    expect(
      await updateSeries(a.staff, ids[2], {
        ...weekly,
        startTime: "19:00",
        minutes: 60,
        capacity: 5,
        times: 4,
        planned: 4,
      }),
    ).toEqual({ saved: 3, added: 0, movedBookings: 1 });

    const all = await a.sessionsOf(eventId);
    const now = ids.map((id) => all.find((s) => s.id === id));
    expect(now.map((s) => s?.seriesIndex)).toEqual([1, 2, 1, 2, 3, 4]);
    expect(now.map((s) => s?.series?.times)).toEqual([2, 2, 4, 4, 4, 4]);
    // The cancelled one keeps its place, so nobody ends up a week early.
    const last = await getMyBooking(customer, { id: made[1].id });
    expect(last && onDay(last)).toBe(dateAt(weekly, 4));
    const first = await getMyBooking(customer, { id: made[0].id });
    expect(first && onDay(first)).toBe(daily(2, "").firstDate);
  }, 20_000);

  test("it can get longer, but not shorter", async () => {
    const { eventId, ids } = await a.newSeries("longer", 3, 5);
    const from = (days: number, planned: number, times: number) => ({
      ...daily(days, "19:00"),
      capacity: 5,
      times,
      planned,
    });
    expect(await updateSeries(a.staff, ids[2], from(3, 1, 4))).toEqual({
      saved: 1,
      added: 3,
      movedBookings: 0,
    });
    const now = await a.sessionsOf(eventId);
    expect(places(now)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(new Set(now.map((s) => s.seriesId)).size).toBe(1);
    expect(now.map(onDay)).toEqual(
      [1, 2, 3, 4, 5, 6].map((days) => daily(days, "").firstDate),
    );
    expect(await code(updateSeries(a.staff, ids[1], from(2, 5, 4)))).toBe(
      "SERIES_TOO_SHORT",
    );
    expect(
      await code(updateSeries(a.staff, ids[1], from(2, 5, mostDates + 1))),
    ).toBe("SERIES_TOO_LONG");
    // Someone who still sees three sessions would add the others once more.
    expect(await code(updateSeries(a.staff, ids[0], from(1, 3, 6)))).toBe(
      "SERIES_CHANGED",
    );
    expect(await a.sessionsOf(eventId)).toHaveLength(6);
  }, 20_000);

  test("too few seats for one date changes none, and says which", async () => {
    const customer = await a.customer("crowd");
    const { eventId, ids, sessions } = await a.newSeries("crowd", 3, 5);
    await createBooking(customer, customer.accountId, {
      sessionId: ids[1],
      seats: 4,
      note: "",
    });
    const error = await updateSeries(a.staff, ids[0], {
      ...daily(1, "08:00"),
      capacity: 3,
      times: 3,
      planned: 3,
    }).catch((error) => error);
    expect(error.code).toBe("event_sessions_not_oversold");
    expect(error.message).toStartWith(formatDate(sessions[1].startsAt, "UTC"));
    expect((await a.sessionsOf(eventId)).map(atTime)).toEqual(
      Array(3).fill("19:00"),
    );
    // Exactly the number already booked still fits.
    await updateSeries(a.staff, ids[0], {
      ...daily(1, "08:00"),
      capacity: 4,
      times: 3,
      planned: 3,
    });
    expect((await a.sessionsOf(eventId)).map((s) => s.capacity)).toEqual([
      4, 4, 4,
    ]);
  });

  test("the end of the month stays the end of the month", async () => {
    const { eventId, ids } = await a.newSeries("monthly", 4, 5, {
      ...toRule("2031-01-31", "date"),
    });
    await updateSeries(a.staff, ids[1], {
      ...toRule("2031-02-28", "date"),
      startTime: "10:00",
      minutes: 60,
      capacity: 5,
      times: 4,
      planned: 3,
    });
    expect((await a.sessionsOf(eventId)).map(onDay)).toEqual([
      "2031-01-31",
      "2031-02-28",
      "2031-03-31",
      "2031-04-30",
      "2031-05-31",
    ]);
  });

  test("it's at the same local time after the clocks change", async () => {
    // In Sydney that's on 6 April 2031, a Sunday.
    const { eventId } = await sydney.newSeries("clocks", 2, 5, {
      ...toRule("2031-04-04", "week"),
    });
    const [before, after] = await sydney.sessionsOf(eventId);
    expect(before.startsAt.toISOString()).toBe("2031-04-04T08:00:00.000Z");
    expect(after.startsAt.toISOString()).toBe("2031-04-11T09:00:00.000Z");
  });

  test("a cancelled or detached session can't change its series", async () => {
    const { eventId, ids } = await a.newSeries("stuck", 4, 5);
    const alone = { startsAt: inHours(20), endsAt: inHours(21), capacity: 5 };
    await updateSession(a.staff, ids[1], alone);
    await cancelSession(a.staff, ids[2], { reason: "", later: false });
    for (const index of [1, 2]) {
      const times = 4 - index;
      const change = {
        ...daily(9, "19:00"),
        capacity: 5,
        times,
        planned: times,
      };
      expect(await code(updateSeries(a.staff, ids[index], change))).toBe(
        "SERIES_CHANGED",
      );
    }
    // And ending the series leaves the detached one open.
    expect(
      await cancelSession(a.staff, ids[0], { reason: "", later: true }),
    ).toEqual({ sessions: 2, bookings: 0 });
    const open = (await a.sessionsOf(eventId)).filter(
      (s) => s.status === "scheduled",
    );
    expect(open.map((s) => s.id)).toEqual([ids[1]]);
  }, 20_000);

  test("only the store's own staff can", async () => {
    const customer = await a.customer("meddler");
    const { eventId, ids, sessions } = await a.newSeries("guarded", 3, 5);
    const values = { ...daily(1, "03:00"), capacity: 5, times: 3 };
    const change = { ...values, planned: 3 };
    const alone = { startsAt: inHours(9), endsAt: inHours(10), capacity: 5 };
    const foreign = { storeId: a.storeId, userId: b.ownerId };
    for (const intruder of [customer, foreign, b.staff, a.as(null)]) {
      expect(await code(updateSeries(intruder, ids[0], change))).toBe(
        "NOT_FOUND",
      );
      expect(await code(updateSession(intruder, ids[0], alone))).toBe(
        "NOT_FOUND",
      );
      const seen = await withTenant(intruder, (tx) =>
        tx
          .select()
          .from(eventSeries)
          .where(eq(eventSeries.id, sessions[0].seriesId ?? "")),
      );
      expect(seen).toEqual([]);
      const row = { ...values, storeId: a.storeId, eventId };
      expect(
        await code(
          withTenant(intruder, (tx) => tx.insert(eventSeries).values(row)),
        ),
      ).toBe("FORBIDDEN");
    }
    expect((await a.sessionsOf(eventId)).map(atTime)).toEqual(
      Array(3).fill("19:00"),
    );
  }, 20_000);

  test("a session can't be in another event's series, or without a place", async () => {
    const [one, two] = await Promise.all([
      a.newSeries("own", 2, 5),
      a.newSeries("other", 2, 5),
    ]);
    const set = (values: Partial<typeof eventSessions.$inferInsert>) =>
      withTenant(a.staff, (tx) =>
        tx
          .update(eventSessions)
          .set(values)
          .where(eq(eventSessions.id, one.ids[0])),
      ).then(
        () => "no error",
        (error) => error.cause?.constraint,
      );
    expect(
      await set({ seriesId: two.sessions[0].seriesId, seriesIndex: 9 }),
    ).toBe("event_sessions_series_fk");
    expect(await set({ seriesIndex: null })).toBe("event_sessions_in_series");
    expect(await set({ seriesId: null })).toBe("event_sessions_in_series");
    expect(await set({ seriesIndex: 2 })).toBe("event_sessions_series_index");
  });

  test("nobody waits forever when bookings and changes come together", async () => {
    const { eventId, ids } = await a.newSeries("busy", 5, 40);
    const people = await Promise.all(
      Array.from({ length: 8 }, (_, i) => a.customer(`busy${i}`)),
    );
    const change = (index: number, startTime: string) =>
      code(
        updateSeries(a.staff, ids[index], {
          ...daily(index + 1, startTime),
          capacity: 40,
          times: 5 - index,
          planned: 5 - index,
        }),
      );
    const values = { sessionIds: ids, seats: 1, note: "" };
    const outcomes = await Promise.all([
      ...people.map((p) => code(createBookings(p, p.accountId, values))),
      change(0, "10:00"),
      change(2, "11:00"),
      change(0, "12:00"),
      ...people.map((p) => code(createBookings(p, p.accountId, values))),
    ]);
    // One of them can split the series before another is made.
    const refused = outcomes.filter((outcome) => outcome !== "no error");
    expect(new Set(refused)).toEqual(
      new Set(refused.length > 0 ? ["SERIES_CHANGED"] : []),
    );
    expect(await a.sessionsOf(eventId)).toHaveLength(5);
    for (const id of ids) expect(await remaining(a, id)).toBe(24);
  }, 30_000);
});

describe("a series without an end", () => {
  const day = 24 * hour;
  const inDays = (days: number) => new Date(Date.now() + days * day);
  const dateIn = (days: number) => inDays(days).toISOString().slice(0, 10);
  const endless = { times: null, capacity: 5 };
  const weekly = (days: number) => ({
    ...toRule(dateIn(days), "week"),
    startTime: "19:00",
    minutes: 60,
  });
  /** Runs the daily job as if it was some days later. */
  const runJob = (eventId: string, days = 0) =>
    extendEndlessSeries({ now: inDays(days), eventId });
  /** How many sessions it should have by then. Months aren't equally long. */
  const dueIn = (days: number) =>
    datesUntil(weekly(1), bookableUntil(dateIn(days))).length;
  const last = <T>(list: T[]) => list[list.length - 1];
  const newEndless = async (title: string) => {
    const made = await a.newSeries(title, 0, 5, { ...weekly(1), times: null });
    return { ...made, count: made.ids.length };
  };

  test("has the sessions of three months, and gets more every week", async () => {
    const { eventId, count } = await newEndless("endless");
    expect(count).toBe(dueIn(0));
    expect(count).toBeWithin(12, 15);
    const sessions = await a.sessionsOf(eventId);
    expect(
      last(sessions).startsAt.toISOString().slice(0, 10) <=
        bookableUntil(dateIn(0)),
    ).toBe(true);
    expect(sessions[0].series).toMatchObject({ endless: true, times: count });

    expect(await runJob(eventId)).toMatchObject({ added: 0, failed: 0 });
    // In two weeks there are more. Running it again changes nothing.
    const more = dueIn(14) - count;
    expect(more).toBeWithin(1, 4);
    for (const added of [more, 0]) {
      expect(await runJob(eventId, 14)).toMatchObject({ added, failed: 0 });
      expect(await a.sessionsOf(eventId)).toHaveLength(dueIn(14));
    }
    const customer = await a.customer("early");
    const newest = last(await a.sessionsOf(eventId));
    await createBooking(customer, customer.accountId, {
      sessionId: newest.id,
      seats: 1,
      note: "",
    });
    expect(await remaining(a, newest.id)).toBe(4);
  }, 20_000);

  test("has its first session, also if that's further ahead", async () => {
    const { ids, eventId } = await a.newSeries("later", 0, 5, {
      ...weekly(200),
      times: null,
    });
    expect(ids).toHaveLength(1);
    await runJob(eventId, 130);
    expect((await a.sessionsOf(eventId)).length).toBeGreaterThan(1);
  }, 20_000);

  test("skips what was missed while the job didn't run", async () => {
    const { eventId, count } = await newEndless("missed");
    await runJob(eventId, 200);
    const event = await getEventForStaff(a.staff, eventId);
    const added = event?.sessions.slice(count) ?? [];
    expect(added[0].startsAt > inDays(200)).toBe(true);
    // The places of the ones it skipped stay empty.
    expect(added[0].seriesIndex).toBeGreaterThan(count + 1);
    expect(last(added).seriesIndex).toBe(last(added).series?.times ?? 0);
  }, 20_000);

  test("stops when staff cancel the rest, or the event", async () => {
    const [ended, dropped, other] = [
      await newEndless("ended"),
      await newEndless("dropped"),
      await newEndless("goes-on"),
    ];
    const answer = { reason: "", later: true };
    await cancelSession(a.staff, ended.ids[4], answer);
    await cancelEvent(a.staff, dropped.eventId, "");
    // Only this one session.
    await cancelSession(a.staff, last(other.ids), { ...answer, later: false });
    for (const made of [ended, dropped, other]) await runJob(made.eventId, 30);
    expect(await a.sessionsOf(ended.eventId)).toHaveLength(ended.count);
    expect(await a.sessionsOf(dropped.eventId)).toHaveLength(dropped.count);
    const more = await a.sessionsOf(other.eventId);
    expect(more.length).toBeGreaterThan(other.count);
    expect(more[other.count - 1].status).toBe("cancelled");
  }, 20_000);

  test("can be given an end, and lose it again", async () => {
    const { eventId, ids, count } = await newEndless("undecided");
    const from = (planned: number, times: number | null) => ({
      ...weekly(1),
      ...endless,
      planned,
      times,
    });
    const state = async () => {
      const [{ series }] = await a.sessionsOf(eventId);
      return [series?.endless, series?.times];
    };
    await updateSeries(a.staff, ids[0], from(count, count + 1));
    expect(await state()).toEqual([false, count + 1]);
    await runJob(eventId, 60);
    expect(await state()).toEqual([false, count + 1]);
    // It already has more than three months, so nothing is added yet.
    await updateSeries(a.staff, ids[0], from(count + 1, null));
    expect(await state()).toEqual([true, count + 1]);
  }, 20_000);

  test("changing the rule halfway ends the old one, and the new one goes on", async () => {
    const { eventId, ids, count } = await newEndless("rerouted-endless");
    const planned = count - 3;
    await updateSeries(a.staff, ids[3], {
      ...weekly(24),
      ...toRule(dateIn(24), "fortnight"),
      ...endless,
      planned,
    });
    await runJob(eventId, 365);
    const event = await getEventForStaff(a.staff, eventId);
    const all = event?.sessions ?? [];
    const old = all.filter((s) => s.series?.repeat === "week");
    const now = all.filter((s) => s.series?.repeat === "fortnight");
    expect(old.map((s) => s.seriesIndex)).toEqual([1, 2, 3]);
    expect(old[0].series).toMatchObject({ endless: false, times: 3 });
    expect(now[0].series?.endless).toBe(true);
    expect(now.length).toBeGreaterThan(planned);
  }, 20_000);

  test("the job and staff at the same time add nothing twice", async () => {
    const { eventId, ids, count } = await newEndless("contested");
    const change = {
      ...weekly(1),
      ...endless,
      startTime: "10:00",
      planned: count,
    };
    const [saved, ...jobs] = await Promise.all([
      code(updateSeries(a.staff, ids[0], change)),
      ...[21, 21, 28, 28].map((days) => runJob(eventId, days)),
    ]);
    expect(["no error", "SERIES_CHANGED"]).toContain(saved);
    expect(jobs.map(({ failed }) => failed)).toEqual([0, 0, 0, 0]);
    // One that finds another at work leaves the rest to the next one. This also
    // checks that every session is at the series' new time.
    const now = (await a.sessionsOf(eventId)).length;
    expect([dueIn(21), dueIn(28)]).toContain(now);
    expect(await runJob(eventId, 28)).toMatchObject({
      added: dueIn(28) - now,
      failed: 0,
    });
    expect(await a.sessionsOf(eventId)).toHaveLength(dueIn(28));
  }, 20_000);

  test("the job waits for staff, and then goes by what they saved", async () => {
    const { eventId } = await newEndless("waits");
    const jobs: ReturnType<typeof runJob>[] = [];
    await withTenant(a.staff, async (tx) => {
      // What every change to sessions starts with.
      await tx
        .select({ id: events.id })
        .from(events)
        .where(eq(events.id, eventId))
        .for("update");
      jobs.push(runJob(eventId, 28));
      await Bun.sleep(200);
      for (const table of [eventSeries, eventSessions]) {
        await tx
          .update(table)
          .set({ capacity: 9 })
          .where(eq(table.eventId, eventId));
      }
    });
    expect(await jobs[0]).toMatchObject({ failed: 0 });
    const sessions = await a.sessionsOf(eventId);
    expect(sessions).toHaveLength(dueIn(28));
    expect(last(sessions).capacity).toBe(9);
  }, 20_000);

  test("the job's role can't do anything else", async () => {
    const [open, closed] = [
      await newEndless("reachable"),
      await a.newSeries("closed", 3, 5),
    ];
    const seriesOf = (made: typeof closed) => made.sessions[0].seriesId ?? "";
    const seen = await withScheduler((tx) =>
      tx.select({ id: eventSeries.id }).from(eventSeries),
    );
    expect(seen.map(({ id }) => id)).toContain(seriesOf(open));
    expect(seen.map(({ id }) => id)).not.toContain(seriesOf(closed));

    const add = (
      made: typeof closed,
      values: Partial<typeof eventSessions.$inferInsert> = {},
    ) =>
      code(
        withScheduler((tx) =>
          tx.insert(eventSessions).values({
            storeId: a.storeId,
            eventId: made.eventId,
            seriesId: seriesOf(made),
            seriesIndex: 99,
            startsAt: inDays(300),
            endsAt: inDays(301),
            capacity: 5,
            ...values,
          }),
        ),
      );
    expect(await add(closed)).toBe("FORBIDDEN");
    expect(await add(open, { seriesId: null, seriesIndex: null })).toBe(
      "FORBIDDEN",
    );
    expect(await add(open, { seatsTaken: 2 })).toBe("FORBIDDEN");
    expect(await add(open, { startsAt: inDays(-2), endsAt: inDays(-1) })).toBe(
      "FORBIDDEN",
    );

    const mine = eq(events.id, open.eventId);
    const attempts = [
      withScheduler((tx) => tx.select().from(bookings)),
      withScheduler((tx) => tx.select().from(storeAccounts)),
      withScheduler((tx) => tx.select().from(eventSessions)),
      withScheduler((tx) => tx.select({ title: events.title }).from(events)),
      withScheduler((tx) => tx.delete(eventSessions)),
      withScheduler((tx) => tx.delete(eventSeries)),
      withScheduler((tx) =>
        tx.update(events).set({ status: "cancelled" }).where(mine),
      ),
      withScheduler((tx) =>
        tx.update(events).set({ updatedAt: new Date() }).where(mine),
      ),
      withScheduler((tx) => tx.update(eventSeries).set({ capacity: 1 })),
      withScheduler((tx) => tx.update(eventSeries).set({ endless: false })),
    ];
    for (const outcome of await Promise.all(attempts.map(code))) {
      expect(outcome).toBe("FORBIDDEN");
    }
  }, 20_000);
});

describe("paying in Shopify", () => {
  type Person = Awaited<ReturnType<Shop["customer"]>>;
  type BookingValues = Partial<typeof bookings.$inferInsert>;
  type PaymentValues = Partial<typeof payments.$inferInsert>;

  beforeAll(async () => {
    installFakeShopify();
    for (const { storeId, staff } of [a, b]) {
      fakeShopify(storeId).setVariant({ variantId: "variant" });
      await withTenant(staff, (tx) =>
        tx.insert(shopifyConnections).values({
          storeId,
          shopDomain: `test-${run}.myshopify.com`,
        }),
      );
    }
  });

  const link = (shop: Shop, eventId: string, tenant = shop.staff) =>
    withTenant(tenant, (tx) =>
      tx
        .update(events)
        .set({ shopifyProductId: "product", shopifyVariantId: "variant" })
        .where(eq(events.id, eventId))
        .returning({ id: events.id }),
    );
  const linkedEvent = async (shop: Shop, title: string, priceMinor = 5000) => {
    const event = await shop.newEvent(title, 10, priceMinor);
    await link(shop, event.eventId);
    return event;
  };
  const openPayment = async (person: Person, values: PaymentValues = {}) => {
    const [payment] = await withTenant(person, (tx) =>
      tx
        .insert(payments)
        .values({
          storeId: person.storeId,
          accountId: person.accountId,
          currency: "AUD",
          ...values,
        })
        .returning(),
    );
    return payment;
  };
  /** Without its draft order, which createBookings makes afterwards. */
  const insert = (
    person: Person,
    sessionId: string,
    paymentId: string | null,
    seats = 1,
  ) =>
    withTenant(person, async (tx) => {
      const [booking] = await tx
        .insert(bookings)
        .values({
          storeId: person.storeId,
          accountId: person.accountId,
          sessionId,
          seats,
          paymentId,
        })
        .returning({ id: bookings.id, paymentId: bookings.paymentId });
      return booking;
    });
  const book = async (person: Person, sessionId: string, seats = 1) => {
    const payment = await openPayment(person);
    return (await insert(person, sessionId, payment.id, seats)).id;
  };
  const asPerson = (
    tenant: { storeId: string; userId: string | null },
    id: string,
    values: BookingValues,
  ) =>
    withTenant(tenant, (tx) =>
      tx.update(bookings).set(values).where(eq(bookings.id, id)),
    );
  /** A booking for a linked event, with a payment that's still open. */
  const checkout = async (title: string, seats = 2) => {
    const customer = await a.customer(title);
    const event = await linkedEvent(a, title);
    const payment = await openPayment(customer);
    const { id } = await insert(
      customer,
      event.first.sessionId,
      payment.id,
      seats,
    );
    return { ...event, customer, id, paymentId: payment.id };
  };
  const setPayment = (
    id: string,
    values: PaymentValues,
    storeId: string | null = a.storeId,
  ) =>
    withPayments(storeId, (tx) =>
      tx
        .update(payments)
        .set(values)
        .where(eq(payments.id, id))
        .returning({ id: payments.id }),
    );
  const setBooking = (
    id: string,
    values: BookingValues,
    storeId: string | null = a.storeId,
  ) =>
    withPayments(storeId, (tx) =>
      tx
        .update(bookings)
        .set(values)
        .where(eq(bookings.id, id))
        .returning({ id: bookings.id }),
    );
  const paid = (amountMinor: number) => ({
    status: "paid" as const,
    amountMinor,
    shopifyOrderId: `order-${crypto.randomUUID()}`,
  });
  const runOut = (paymentId: string) =>
    owner.query(
      "update payments set expires_at = now() - interval '1 minute' where id = $1",
      [paymentId],
    );
  const stateOf = async (person: Person, id: string) => {
    const booking = await getMyBooking(person, { id });
    return [booking?.status, booking?.paymentStatus, booking?.totalMinor];
  };

  describe("the connection", () => {
    const connection = (storeId: string) => ({
      storeId,
      shopDomain: `test-${run}.myshopify.com`,
    });
    const tokens = (storeId: string) => ({
      storeId,
      clientId: "client",
      clientSecret: "secret-of-the-tokens-app",
      accessToken: "secret-access",
      accessTokenExpiresAt: inHours(1),
      refreshToken: "secret-refresh",
      refreshTokenExpiresAt: inHours(24 * 90),
    });
    const connect = (tenant: Shop["staff"]) =>
      withTenant(tenant, async (tx) => {
        await tx
          .insert(shopifyConnections)
          .values(connection(tenant.storeId))
          .onConflictDoUpdate({
            target: shopifyConnections.storeId,
            set: { status: "active" },
          });
        const { storeId, ...values } = tokens(tenant.storeId);
        await tx
          .insert(shopifyTokens)
          .values({ storeId, ...values })
          .onConflictDoUpdate({ target: shopifyTokens.storeId, set: values });
      });

    test("only an owner makes, changes or ends it", async () => {
      const shop = await openStoreFor("connects");
      const [helper, customer] = await Promise.all([
        shop.customer("helper"),
        shop.customer("shopper"),
      ]);
      await setAccountRole(shop.staff, helper.accountId, "staff");
      const foreign = { storeId: shop.storeId, userId: b.ownerId };
      const others = [helper, customer, foreign, shop.as(null)];
      for (const who of others) {
        const insert = withTenant(who, (tx) =>
          tx.insert(shopifyConnections).values(connection(shop.storeId)),
        );
        expect(await code(insert)).toBe("FORBIDDEN");
      }
      await connect(shop.staff);
      // Connecting again replaces the tokens.
      await connect(shop.staff);
      const mine = eq(shopifyConnections.storeId, shop.storeId);
      for (const who of others) {
        const touched = await withTenant(who, async (tx) => [
          ...(await tx
            .update(shopifyConnections)
            .set({ shopDomain: "evil.myshopify.com" })
            .where(mine)
            .returning({ id: shopifyConnections.storeId })),
          ...(await tx
            .delete(shopifyConnections)
            .where(mine)
            .returning({ id: shopifyConnections.storeId })),
          ...(await tx
            .update(shopifyTokens)
            .set({ accessToken: "mine" })
            .where(eq(shopifyTokens.storeId, shop.storeId))
            .returning({ id: shopifyTokens.storeId })),
        ]);
        expect(touched).toEqual([]);
        // But everyone may know there is one.
        const seen = await withTenant(who, (tx) =>
          tx.select().from(shopifyConnections),
        );
        expect(seen).toMatchObject([
          { ...connection(shop.storeId), status: "active" },
        ]);
      }
      const elsewhere = await withTenant(b.staff, (tx) =>
        tx.select().from(shopifyConnections).where(mine),
      );
      expect(elsewhere).toEqual([]);

      await withTenant(shop.staff, (tx) =>
        tx.delete(shopifyConnections).where(mine),
      );
      const left = await withPayments(shop.storeId, (tx) =>
        tx.select().from(shopifyTokens),
      );
      expect(left).toEqual([]);
    }, 20_000);

    test("nobody who is signed in reads its tokens, not even the owner", async () => {
      const shop = await openStoreFor("secretive");
      await connect(shop.staff);
      const customer = await shop.customer("peeker");
      for (const who of [shop.staff, customer, shop.as(null)]) {
        for (const query of [
          sql`select * from shopify_tokens`,
          sql`select access_token from shopify_tokens`,
          sql`select refresh_token from shopify_tokens`,
          sql`select client_secret from shopify_tokens`,
          sql`select 1 from shopify_tokens where access_token like 's%'`,
          sql`update shopify_tokens set access_token = 'x' returning refresh_token`,
        ]) {
          expect(await code(withTenant(who, (tx) => tx.execute(query)))).toBe(
            "FORBIDDEN",
          );
        }
      }
      const read = (storeId: string | null) =>
        withPayments(storeId, (tx) => tx.select().from(shopifyTokens));
      expect(await read(shop.storeId)).toMatchObject([
        { accessToken: "secret-access", refreshToken: "secret-refresh" },
      ]);
      expect(await read(b.storeId)).toEqual([]);
      expect(await read(null)).toEqual([]);
    }, 20_000);

    const app = (storeId: string) => ({
      storeId,
      shopDomain: `test-${run}.myshopify.com`,
      clientId: "client",
      clientSecret: "secret-of-the-app",
    });
    type Someone = { storeId: string; userId: string | null };
    const saveApp = (tenant: Someone, storeId = tenant.storeId) =>
      withTenant(tenant, (tx) => {
        const { storeId: _, ...values } = app(storeId);
        return tx
          .insert(shopifyApps)
          .values({ storeId, ...values })
          .onConflictDoUpdate({ target: shopifyApps.storeId, set: values });
      });
    const idOfApp = { id: shopifyApps.clientId };

    test("only an owner saves, changes or removes its app", async () => {
      const shop = await openStoreFor("brings");
      const [helper, customer] = await Promise.all([
        shop.customer("helper"),
        shop.customer("shopper"),
      ]);
      await setAccountRole(shop.staff, helper.accountId, "staff");
      const foreign = { storeId: shop.storeId, userId: b.ownerId };
      const others = [helper, customer, foreign, shop.as(null)];
      for (const who of others) {
        expect(await code(saveApp(who))).toBe("FORBIDDEN");
      }
      // Nor for another store than the one they're in.
      expect(await code(saveApp(b.staff, shop.storeId))).toBe("FORBIDDEN");
      await saveApp(shop.staff);
      await saveApp(shop.staff);
      const mine = eq(shopifyApps.storeId, shop.storeId);
      const touch = (who: Someone) =>
        withTenant(who, async (tx) => [
          ...(await tx.select(idOfApp).from(shopifyApps).where(mine)),
          ...(await tx
            .update(shopifyApps)
            .set({ clientSecret: "a-secret-that-i-know" })
            .where(mine)
            .returning(idOfApp)),
          ...(await tx.delete(shopifyApps).where(mine).returning(idOfApp)),
        ]);
      for (const who of [...others, b.staff]) {
        expect(await touch(who)).toEqual([]);
      }
      const read = () =>
        withPayments(shop.storeId, (tx) => tx.select().from(shopifyApps));
      expect(await read()).toEqual([app(shop.storeId)]);
      expect(await touch(shop.staff)).toHaveLength(3);
      expect(await read()).toEqual([]);
    }, 20_000);

    test("nobody who is signed in reads its app's secret, not even the owner", async () => {
      const shop = await openStoreFor("discreet");
      await saveApp(shop.staff);
      const customer = await shop.customer("peeker");
      for (const who of [shop.staff, customer, shop.as(null)]) {
        for (const query of [
          sql`select * from shopify_apps`,
          sql`select client_secret from shopify_apps`,
          sql`select 1 from shopify_apps where client_secret like 's%'`,
          sql`update shopify_apps set client_id = client_secret`,
          sql`update shopify_apps set client_id = 'x' returning client_secret`,
        ]) {
          expect(await code(withTenant(who, (tx) => tx.execute(query)))).toBe(
            "FORBIDDEN",
          );
        }
      }
      // The rest is for the owner's page.
      const visible = { ...idOfApp, shopDomain: shopifyApps.shopDomain };
      const [seen] = await withTenant(shop.staff, (tx) =>
        tx.select(visible).from(shopifyApps),
      );
      expect(seen.id).toBe("client");
      // The payments role reads it for one store at a time, and leaves it alone.
      const read = (storeId: string | null) =>
        withPayments(storeId, (tx) => tx.select().from(shopifyApps));
      expect(await read(shop.storeId)).toEqual([app(shop.storeId)]);
      expect(await read(b.storeId)).toEqual([]);
      expect(await read(null)).toEqual([]);
      for (const query of [
        sql`update shopify_apps set client_id = 'x'`,
        sql`update shopify_tokens set client_id = 'x'`,
        sql`update shopify_tokens set client_secret = 'x'`,
        sql`delete from shopify_apps`,
        sql`insert into shopify_apps values (${b.storeId}, 'a.myshopify.com', 'x', 'long-enough-secret')`,
      ]) {
        const attempt = withPayments(shop.storeId, (tx) => tx.execute(query));
        expect(await code(attempt)).toBe("FORBIDDEN");
      }
      const scheduler = withScheduler((tx) => tx.select().from(shopifyApps));
      expect(await code(scheduler)).toBe("FORBIDDEN");
    }, 20_000);

    test("an app is for a shop at Shopify, with a secret that isn't guessed", async () => {
      const shop = await openStoreFor("careless");
      const save = (values: Partial<typeof shopifyApps.$inferInsert>) =>
        withTenant(shop.staff, (tx) =>
          tx.insert(shopifyApps).values({ ...app(shop.storeId), ...values }),
        );
      expect(await code(save({ shopDomain: "evil.com" }))).toBe(
        "shopify_apps_domain",
      );
      expect(await code(save({ clientSecret: "" }))).toBe(
        "shopify_apps_secret",
      );
    });

    test("the payments role can renew the tokens, and end it", async () => {
      const shop = await openStoreFor("renews");
      await connect(shop.staff);
      const change = (
        values: Partial<typeof shopifyConnections.$inferInsert>,
        storeId: string | null = shop.storeId,
      ) =>
        withPayments(storeId, (tx) =>
          tx
            .update(shopifyConnections)
            .set(values)
            .where(eq(shopifyConnections.storeId, shop.storeId))
            .returning({ status: shopifyConnections.status }),
        );
      await withPayments(shop.storeId, (tx) =>
        tx.update(shopifyTokens).set({ accessToken: "newer" }),
      );
      expect(await change({ status: "disconnected" }, b.storeId)).toEqual([]);
      expect(await change({ status: "disconnected" }, null)).toEqual([]);
      expect(await change({ status: "disconnected" })).toEqual([
        { status: "disconnected" },
      ]);
      expect(await code(change({ status: "active" }))).toBe("FORBIDDEN");
      expect(await code(change({ shopDomain: "evil.myshopify.com" }))).toBe(
        "FORBIDDEN",
      );
      const row = connection(shop.storeId);
      const attempts = [
        withPayments(shop.storeId, (tx) => tx.delete(shopifyConnections)),
        withPayments(shop.storeId, (tx) => tx.delete(shopifyTokens)),
        withPayments(shop.storeId, (tx) =>
          tx.insert(shopifyConnections).values(row),
        ),
      ];
      for (const result of await Promise.all(attempts.map(code))) {
        expect(result).toBe("FORBIDDEN");
      }
      // A webhook knows the shop, but not which store it belongs to.
      const found = await withPayments(null, (tx) =>
        tx
          .select({ storeId: shopifyConnections.storeId })
          .from(shopifyConnections)
          .where(eq(shopifyConnections.storeId, shop.storeId)),
      );
      expect(found).toHaveLength(1);
    }, 20_000);

    test("tokens can only go to a shop at Shopify", async () => {
      const shop = await openStoreFor("domains");
      for (const shopDomain of [
        "evil.com",
        "evil.com/x.myshopify.com",
        "myshopify.com",
        "x.myshopify.com.evil.com",
      ]) {
        const attempt = withTenant(shop.staff, (tx) =>
          tx
            .insert(shopifyConnections)
            .values({ storeId: shop.storeId, shopDomain }),
        );
        expect(await code(attempt)).toBe("shopify_connections_domain");
      }
    });
  });

  test("only staff link an event, to a product and a variant", async () => {
    const customer = await a.customer("linker");
    const { eventId } = await a.newEvent("linking", 5);
    expect(await link(a, eventId, customer)).toEqual([]);
    const half = withTenant(a.staff, (tx) =>
      tx
        .update(events)
        .set({ shopifyVariantId: "variant" })
        .where(eq(events.id, eventId)),
    ).catch((error) => error.cause?.constraint);
    expect(await half).toBe("events_shopify_both");
    expect(await link(a, eventId)).toHaveLength(1);
  });

  test("a booking for a linked event is unpaid, and has no total yet", async () => {
    const customer = await a.customer("linked");
    for (const price of [0, 5000]) {
      const { first, second } = await linkedEvent(a, `linked-${price}`, price);
      const id = await book(customer, first.sessionId, 2);
      expect(await stateOf(customer, id)).toEqual(["pending", "unpaid", 0]);
      await changeBooking(customer, id, {
        sessionId: second.sessionId,
        seats: 3,
      });
      expect(await stateOf(customer, id)).toEqual(["pending", "unpaid", 0]);
    }
    // One that isn't linked still says what it costs, or that it's free.
    const free = await a.newEvent("free", 5, 0);
    const { id } = await insert(customer, free.first.sessionId, null, 2);
    expect(await stateOf(customer, id)).toEqual(["pending", "not_required", 0]);
  }, 20_000);

  test("nobody marks a booking for a linked event as paid", async () => {
    const { customer, id, eventId } = await checkout("nomark");
    for (const who of [a.staff, customer]) {
      expect(await code(resolveBooking(who, id, "mark-paid", ""))).toBe(
        "PAID_IN_SHOPIFY",
      );
    }
    // Not even after unlinking it.
    await withTenant(a.staff, (tx) =>
      tx
        .update(events)
        .set({ shopifyProductId: null, shopifyVariantId: null })
        .where(eq(events.id, eventId)),
    );
    expect(await code(resolveBooking(a.staff, id, "mark-paid", ""))).toBe(
      "PAID_IN_SHOPIFY",
    );
  }, 20_000);

  test("people see their own payments, and staff the store's", async () => {
    const { customer, paymentId } = await checkout("visible");
    const nosy = await a.customer("nosypayer");
    const sees = async (tenant: Parameters<typeof withTenant>[0]) =>
      (
        await withTenant(tenant, (tx) =>
          tx.select().from(payments).where(eq(payments.id, paymentId)),
        )
      ).length;
    expect(await sees(customer)).toBe(1);
    expect(await sees(a.staff)).toBe(1);
    for (const who of [
      nosy,
      b.staff,
      a.as(null),
      { storeId: a.storeId, userId: b.ownerId },
      { storeId: b.storeId, userId: customer.userId },
    ]) {
      expect(await sees(who)).toBe(0);
    }
  });

  test("a customer opens a payment for themselves, and that's all they decide", async () => {
    const [customer, other] = await Promise.all([
      a.customer("opener"),
      a.customer("notopener"),
    ]);
    const { accountId } = other;
    expect(await code(openPayment(customer, { accountId }))).toBe("FORBIDDEN");
    expect(await code(openPayment(customer, { storeId: b.storeId }))).toBe(
      "FORBIDDEN",
    );
    const payment = await openPayment(customer, {
      status: "paid",
      amountMinor: 1,
      currency: "VND",
      shopifyDraftOrderId: "someone-elses",
      shopifyOrderId: "someone-elses",
      invoiceUrl: "https://example.com",
      expiresAt: inHours(1000),
      claimedUntil: inHours(1000),
    });
    expect(payment).toMatchObject({
      status: "open",
      amountMinor: null,
      currency: "AUD",
      shopifyDraftOrderId: null,
      shopifyOrderId: null,
      invoiceUrl: null,
      checkedAt: null,
      claimedUntil: null,
    });
    expect(+payment.expiresAt - +payment.createdAt).toBe(hour / 2);
    for (const who of [customer, a.staff]) {
      const attempts = [
        withTenant(who, (tx) => tx.update(payments).set(paid(0))),
        withTenant(who, (tx) =>
          tx.update(payments).set({ shopifyDraftOrderId: "x" }),
        ),
        withTenant(who, (tx) => tx.delete(payments)),
      ];
      for (const result of await Promise.all(attempts.map(code))) {
        expect(result).toBe("FORBIDDEN");
      }
    }
  }, 20_000);

  test("a booking gets a payment of the same person, once", async () => {
    const { customer, id, second, paymentId } = await checkout("attached");
    const other = await a.customer("attacher");
    const [mine, theirs, elsewhere] = await Promise.all([
      openPayment(customer),
      openPayment(other),
      openPayment(await b.customer("attached")),
    ]);
    for (const change of [{ paymentId: mine.id }, { paymentId: null }]) {
      for (const who of [customer, a.staff]) {
        expect(await code(asPerson(who, id, change))).toBe("BOOKING_IMMUTABLE");
      }
    }
    const next = (payment: string | null) =>
      code(insert(customer, second.sessionId, payment));
    for (const payment of [theirs, elsewhere]) {
      expect(await next(payment.id)).toBe("CHECKOUT_CLOSED");
    }
    // It could never be paid, and would keep its seats.
    expect(await next(null)).toBe("CHECKOUT_NEEDED");
    // Its draft order wouldn't have this booking in it.
    await setPayment(paymentId, { shopifyDraftOrderId: `draft-${paymentId}` });
    expect(await next(paymentId)).toBe("CHECKOUT_CLOSED");
    await runOut(mine.id);
    expect(await next(mine.id)).toBe("CHECKOUT_CLOSED");

    const fresh = await openPayment(customer);
    expect(await next(fresh.id)).toBe("no error");
    const { first: unlinked } = await a.newEvent("unlinked", 5);
    expect(await code(insert(customer, unlinked.sessionId, fresh.id))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
  }, 20_000);

  test("a payment needs a shop to pay in", async () => {
    const shop = await openStoreFor("shopless");
    const customer = await shop.customer("shopless");
    expect(await code(openPayment(customer))).toBe("CHECKOUT_UNAVAILABLE");
    await withTenant(shop.staff, (tx) =>
      tx.insert(shopifyConnections).values({
        storeId: shop.storeId,
        shopDomain: `test-${run}.myshopify.com`,
      }),
    );
    expect(await code(openPayment(customer))).toBe("no error");
    await withPayments(shop.storeId, (tx) =>
      tx.update(shopifyConnections).set({ status: "disconnected" }),
    );
    expect(await code(openPayment(customer))).toBe("CHECKOUT_UNAVAILABLE");
  });

  test("a booking keeps its way of paying when its event is linked or unlinked", async () => {
    const customer = await a.customer("switcher");
    const { eventId, first } = await a.newEvent("switched", 10, 5000);
    const { id } = await insert(customer, first.sessionId, null, 2);
    await link(a, eventId);
    await withTenant(a.staff, (tx) =>
      tx.update(events).set({ priceMinor: 0 }).where(eq(events.id, eventId)),
    );
    const { sessionId } = first;
    await changeBooking(customer, id, { sessionId, seats: 3 });
    expect(await stateOf(customer, id)).toEqual(["pending", "unpaid", 15000]);
    await resolveBooking(a.staff, id, "mark-paid", "");
    expect((await stateOf(customer, id))[1]).toBe("paid");

    const linked = await checkout("unlinks");
    await withTenant(a.staff, (tx) =>
      tx
        .update(events)
        .set({ shopifyProductId: null, shopifyVariantId: null, priceMinor: 0 })
        .where(eq(events.id, linked.eventId)),
    );
    // It isn't free all of a sudden.
    await asPerson(linked.customer, linked.id, { seats: 3 });
    expect(await stateOf(linked.customer, linked.id)).toEqual([
      "pending",
      "unpaid",
      0,
    ]);
  }, 20_000);

  test("a booking is paid once its payment is, for what Shopify charged", async () => {
    const { customer, id, paymentId } = await checkout("pays");
    const change = { paymentStatus: "paid" as const, totalMinor: 9000 };
    expect(await code(setBooking(id, change))).toBe("PAYMENT_NOT_ALLOWED");
    await setPayment(paymentId, paid(9000));
    expect(await code(setBooking(id, { ...change, totalMinor: -1 }))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    // Nothing was cancelled, so there's nothing to refund.
    expect(
      await code(setBooking(id, { paymentStatus: "refund_requested" })),
    ).toBe("PAYMENT_NOT_ALLOWED");
    expect(await setBooking(id, change)).toHaveLength(1);
    expect(await stateOf(customer, id)).toEqual(["pending", "paid", 9000]);
    // The webhook can come twice.
    expect(await setBooking(id, change)).toHaveLength(1);
    expect(await code(setBooking(id, { totalMinor: 1 }))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    expect(await code(setBooking(id, { paymentStatus: "unpaid" }))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    expect(
      await code(
        changeBooking(customer, id, {
          sessionId: (await getMyBooking(customer, { id }))?.sessionId ?? "",
          seats: 5,
        }),
      ),
    ).toBe("SEATS_LOCKED");
  }, 20_000);

  test("an order of 0 counts as paid", async () => {
    const { customer, id, paymentId } = await checkout("discounted");
    await setPayment(paymentId, paid(0));
    await setBooking(id, { paymentStatus: "paid", totalMinor: 0 });
    expect(await stateOf(customer, id)).toEqual(["pending", "paid", 0]);
  });

  test("paying for a booking that was cancelled asks for a refund", async () => {
    const { customer, id, paymentId } = await checkout("toolate");
    await cancelBooking(customer, id, { reason: "", requestRefund: false });
    await setPayment(paymentId, paid(9000));
    expect(
      await code(setBooking(id, { paymentStatus: "paid", totalMinor: 9000 })),
    ).toBe("PAYMENT_NOT_ALLOWED");
    expect(await code(setBooking(id, { paymentStatus: "refunded" }))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    await setBooking(id, {
      paymentStatus: "refund_requested",
      totalMinor: 9000,
      refundReason: "Paid too late",
      refundKey: crypto.randomUUID(),
    });
    expect(await stateOf(customer, id)).toEqual([
      "cancelled",
      "refund_requested",
      9000,
    ]);
    // Refunded only when the payment is.
    expect(await code(setBooking(id, { paymentStatus: "refunded" }))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    await setPayment(paymentId, { status: "refunded" });
    await setBooking(id, { paymentStatus: "refunded" });
    expect((await stateOf(customer, id))[1]).toBe("refunded");
  }, 20_000);

  test("a refund in Shopify shows, whatever was decided here", async () => {
    const { customer, id, paymentId, first } = await checkout("refunded");
    await setPayment(paymentId, paid(9000));
    await setBooking(id, { paymentStatus: "paid", totalMinor: 9000 });
    await setPayment(paymentId, { status: "refunded" });
    await setBooking(id, { paymentStatus: "refunded" });
    // Its seats are for someone else.
    expect(await stateOf(customer, id)).toEqual([
      "cancelled",
      "refunded",
      9000,
    ]);
    expect(await remaining(a, first.sessionId)).toBe(10);

    const declined = await checkout("declined");
    await setPayment(declined.paymentId, paid(9000));
    await setBooking(declined.id, { paymentStatus: "paid", totalMinor: 9000 });
    await resolveBooking(a.staff, declined.id, "cancel", "");
    await resolveBooking(a.staff, declined.id, "decline-refund", "");
    await setPayment(declined.paymentId, { status: "refunded" });
    await setBooking(declined.id, { paymentStatus: "refunded" });
    expect((await stateOf(declined.customer, declined.id))[1]).toBe("refunded");
  }, 20_000);

  test("money can still go back after an order was cancelled without it", async () => {
    const { customer, id, paymentId } = await checkout("kept");
    await setPayment(paymentId, paid(9000));
    await setBooking(id, { paymentStatus: "paid", totalMinor: 9000 });
    await setPayment(paymentId, { status: "refunded" });
    await setBooking(id, { paymentStatus: "refunded", refundedMinor: 1000 });
    await setBooking(id, { refundedMinor: 9000 });
    expect(await getMyBooking(customer, { id })).toMatchObject({
      paymentStatus: "refunded",
      refundedMinor: 9000,
    });
    // Only more of it, and it stays closed.
    expect(await code(setBooking(id, { refundedMinor: 8000 }))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    expect(await code(setBooking(id, { paymentStatus: "paid" }))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    for (const who of [customer, a.staff]) {
      expect(await code(asPerson(who, id, { refundedMinor: 0 }))).toBe(
        "FORBIDDEN",
      );
    }
  }, 20_000);

  test("staff decide on a refund with a key, which stays the same", async () => {
    const { customer, id, paymentId } = await checkout("keyed");
    const key = { refundKey: crypto.randomUUID() };
    expect(await code(asPerson(a.staff, id, key))).toBe("PAYMENT_NOT_ALLOWED");
    await setPayment(paymentId, paid(9000));
    await setBooking(id, { paymentStatus: "paid", totalMinor: 9000 });
    await cancelBooking(customer, id, { reason: "", requestRefund: true });
    expect(await code(asPerson(customer, id, key))).toBe("PAYMENT_NOT_ALLOWED");
    await asPerson(a.staff, id, key);
    expect(await code(resolveBooking(a.staff, id, "decline-refund", ""))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    const other = { refundKey: crypto.randomUUID() };
    expect(await code(asPerson(a.staff, id, other))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    expect(await code(setBooking(id, other))).toBe("PAYMENT_NOT_ALLOWED");
    // Whether the money went back isn't up to them.
    const refunded = { paymentStatus: "refunded" as const };
    expect(await code(asPerson(a.staff, id, refunded))).toBe(
      "REFUND_IN_SHOPIFY",
    );
    expect(await code(asPerson(a.staff, id, { refundedMinor: 9000 }))).toBe(
      "FORBIDDEN",
    );
    expect(await code(resolveBooking(customer, id, "refund", ""))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
  }, 20_000);

  test("one booking of a payment is refunded once all of it went back", async () => {
    const customer = await a.customer("shares");
    const { first, second } = await linkedEvent(a, "shares");
    const payment = await openPayment(customer);
    const one = (await insert(customer, first.sessionId, payment.id, 2)).id;
    const two = (await insert(customer, second.sessionId, payment.id, 2)).id;
    expect(await code(setBooking(one, { refundedMinor: 1 }))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
    await setPayment(payment.id, paid(9000));
    await setBooking(one, { paymentStatus: "paid", totalMinor: 9000 });
    await setBooking(two, { paymentStatus: "paid", totalMinor: 0 });

    const refunded = { paymentStatus: "refunded" as const };
    expect(await code(setBooking(one, refunded))).toBe("PAYMENT_NOT_ALLOWED");
    await setBooking(one, { refundedMinor: 4000 });
    expect(await stateOf(customer, one)).toEqual(["pending", "paid", 9000]);
    for (const refundedMinor of [3000, 0, -1]) {
      expect(await code(setBooking(one, { refundedMinor }))).toBe(
        "PAYMENT_NOT_ALLOWED",
      );
    }
    expect(await code(setBooking(one, refunded))).toBe("PAYMENT_NOT_ALLOWED");
    expect(
      await code(setBooking(one, { ...refunded, refundedMinor: 8999 })),
    ).toBe("PAYMENT_NOT_ALLOWED");
    const tooMuch = setBooking(one, { refundedMinor: 9001 });
    expect(await tooMuch.catch((error) => error.cause?.constraint)).toBe(
      "bookings_refunded_at_most_total",
    );
    await setBooking(one, { ...refunded, refundedMinor: 9000 });
    expect(await stateOf(customer, one)).toEqual([
      "cancelled",
      "refunded",
      9000,
    ]);
    expect(await remaining(a, first.sessionId)).toBe(10);
    expect(await remaining(a, second.sessionId)).toBe(8);

    // The other cost nothing, so its amount doesn't say that anyone decided.
    expect(await code(setBooking(two, refunded))).toBe("PAYMENT_NOT_ALLOWED");
    await cancelBooking(customer, two, { reason: "", requestRefund: true });
    expect(await code(setBooking(two, refunded))).toBe("PAYMENT_NOT_ALLOWED");
    await asPerson(a.staff, two, { refundKey: crypto.randomUUID() });
    expect(await setBooking(two, refunded)).toHaveLength(1);
  }, 20_000);

  test("money only goes back by itself when the seats were gone", async () => {
    const { paymentId } = await checkout("notdue");
    const due = { refundDue: true };
    expect(await code(setPayment(paymentId, due))).toBe("CHECKOUT_NOT_ALLOWED");
    expect(await code(setPayment(paymentId, { ...paid(1), ...due }))).toBe(
      "CHECKOUT_NOT_ALLOWED",
    );
    await setPayment(paymentId, paid(1));
    expect(await code(setPayment(paymentId, due))).toBe("CHECKOUT_NOT_ALLOWED");
    // What was sold can't change any more either.
    expect(
      await code(setPayment(paymentId, { shopifyVariantId: "other" })),
    ).toBe("CHECKOUT_NOT_ALLOWED");

    const late = await checkout("due");
    await runOut(late.paymentId);
    await setBooking(late.id, { status: "cancelled" });
    await setPayment(late.paymentId, { status: "expired" });
    expect(await code(setPayment(late.paymentId, due))).toBe(
      "CHECKOUT_NOT_ALLOWED",
    );
    await setPayment(late.paymentId, { ...paid(1), ...due });
    expect(await code(setPayment(late.paymentId, { refundDue: false }))).toBe(
      "no error",
    );
  }, 20_000);

  test("lapsed seats are only a number, and only of the store asked about", async () => {
    const { paymentId, first } = await checkout("counted", 3);
    const lapsed = (tenant: Parameters<typeof withTenant>[0]) =>
      withTenant(tenant, async (tx) => {
        const { rows } = await tx.execute(
          sql`select * from app.lapsed_seats() where session_id = ${first.sessionId}`,
        );
        return rows;
      });
    expect(await lapsed(a.as(null))).toEqual([]);
    await runOut(paymentId);
    expect(await lapsed(a.as(null))).toEqual([
      { session_id: first.sessionId, seats: 3 },
    ]);
    expect(await lapsed(b.staff)).toEqual([]);
  });

  test("seats that nobody paid for are free again after 30 minutes", async () => {
    const { customer, id, paymentId, first } = await checkout("lapsed");
    await resolveBooking(a.staff, id, "accept", "");
    const cancel = { status: "cancelled" as const, cancelReason: "Not paid" };
    expect(await code(setBooking(id, cancel))).toBe("STATUS_NOT_ALLOWED");
    expect(await code(setPayment(paymentId, { status: "expired" }))).toBe(
      "CHECKOUT_NOT_ALLOWED",
    );
    await runOut(paymentId);
    for (const status of ["rejected", "pending"] as const) {
      expect(await code(setBooking(id, { status }))).toBe("STATUS_NOT_ALLOWED");
    }
    // They look free right away.
    expect(await remaining(a, first.sessionId)).toBe(10);
    await setBooking(id, cancel);
    await setPayment(paymentId, { status: "expired" });
    expect(await stateOf(customer, id)).toEqual(["cancelled", "unpaid", 0]);
    expect(await remaining(a, first.sessionId)).toBe(10);
  }, 20_000);

  test("a session that has started doesn't keep them", async () => {
    const { customer, id, paymentId, first } = await checkout("begun");
    await owner.query(
      "update event_sessions set starts_at = now() - interval '1 hour' where id = $1",
      [first.sessionId],
    );
    await runOut(paymentId);
    await setPayment(paymentId, { status: "expired" });
    await setBooking(id, { status: "cancelled" });
    expect((await stateOf(customer, id))[0]).toBe("cancelled");
  });

  test("a late payment counts while the booking is open", async () => {
    const { customer, id, paymentId } = await checkout("justintime");
    await runOut(paymentId);
    await setPayment(paymentId, paid(9000));
    expect(await code(setBooking(id, { status: "cancelled" }))).toBe(
      "STATUS_NOT_ALLOWED",
    );
    await setBooking(id, { paymentStatus: "paid", totalMinor: 9000 });
    expect(await stateOf(customer, id)).toEqual(["pending", "paid", 9000]);
    expect(await code(setBooking(id, { status: "cancelled" }))).toBe(
      "STATUS_NOT_ALLOWED",
    );
  });

  test("a payment only goes forward", async () => {
    const { customer, id, paymentId } = await checkout("forward");
    const attempt = (values: PaymentValues) =>
      code(setPayment(paymentId, values));
    await setPayment(paymentId, { shopifyDraftOrderId: `one-${paymentId}` });
    // As when the seats change.
    await setPayment(paymentId, { shopifyDraftOrderId: null });
    await setPayment(paymentId, { shopifyDraftOrderId: `two-${paymentId}` });
    expect(await attempt({ status: "refunded" })).toBe("CHECKOUT_NOT_ALLOWED");
    expect(await attempt({ amountMinor: 1 })).toBe("CHECKOUT_NOT_ALLOWED");
    // With nothing left to pay for, it doesn't have to wait.
    await cancelBooking(customer, id, { reason: "", requestRefund: false });
    expect(await attempt({ status: "expired" })).toBe("no error");
    expect(await attempt({ status: "open" })).toBe("CHECKOUT_NOT_ALLOWED");
    expect(await attempt({ shopifyDraftOrderId: "three" })).toBe(
      "CHECKOUT_NOT_ALLOWED",
    );
    // Someone can pay just before the draft order is deleted.
    expect(await attempt(paid(9000))).toBe("no error");
    for (const values of [
      { status: "open" },
      { status: "expired" },
      { amountMinor: 1 },
      { shopifyOrderId: "other" },
    ] as const) {
      expect(await attempt(values)).toBe("CHECKOUT_NOT_ALLOWED");
    }
    expect(await attempt({ status: "refunded" })).toBe("no error");
    expect(await attempt({ status: "paid" })).toBe("CHECKOUT_NOT_ALLOWED");
  }, 20_000);

  test("the payments role stays in one store, and only looks around without", async () => {
    const { id, paymentId } = await checkout("roaming");
    const { id: unpaid } = await insert(
      await a.customer("cash"),
      (await a.newEvent("cash", 5)).first.sessionId,
      null,
    );
    const both = inArray(bookings.id, [id, unpaid]);
    const seen = (storeId: string | null) =>
      withPayments(storeId, async (tx) => ({
        payments: (
          await tx.select().from(payments).where(eq(payments.id, paymentId))
        ).length,
        bookings: (
          await tx.select({ id: bookings.id }).from(bookings).where(both)
        ).map((booking) => booking.id),
        events: (await tx.select({ id: events.id }).from(events)).length > 0,
      }));
    // The one without a payment is none of its business.
    expect(await seen(a.storeId)).toEqual({
      payments: 1,
      bookings: [id],
      events: true,
    });
    expect(await seen(b.storeId)).toMatchObject({ payments: 0, bookings: [] });
    expect(await seen(null)).toEqual({
      payments: 1,
      bookings: [],
      events: false,
    });
    await runOut(paymentId);
    for (const storeId of [b.storeId, null]) {
      expect(await setPayment(paymentId, paid(0), storeId)).toEqual([]);
      expect(await setBooking(id, { status: "cancelled" }, storeId)).toEqual(
        [],
      );
    }
    expect(await setBooking(unpaid, { status: "cancelled" })).toEqual([]);
    // It can claim one, so that nobody else settles it.
    expect(
      await setPayment(paymentId, { claimedUntil: inHours(1) }),
    ).toHaveLength(1);
  }, 20_000);

  test("the payments role can't do anything else", async () => {
    const { id, paymentId, second, customer } = await checkout("confined");
    const as = <T>(run: Parameters<typeof withPayments<T>>[1]) =>
      withPayments(a.storeId, run);
    const attempts = [
      setBooking(id, { seats: 1 }),
      setBooking(id, { sessionId: second.sessionId }),
      setBooking(id, { note: "x" }),
      setBooking(id, { paymentId: null }),
      setPayment(paymentId, { expiresAt: inHours(9) }),
      setPayment(paymentId, { accountId: customer.accountId }),
      setPayment(paymentId, { currency: "VND" }),
      as((tx) => tx.select({ note: bookings.note }).from(bookings)),
      as((tx) => tx.delete(bookings)),
      as((tx) => tx.delete(payments)),
      as((tx) =>
        tx.insert(payments).values({
          storeId: a.storeId,
          accountId: customer.accountId,
          currency: "AUD",
        }),
      ),
      as((tx) =>
        tx.insert(bookings).values({
          storeId: a.storeId,
          accountId: customer.accountId,
          sessionId: second.sessionId,
          seats: 1,
          paymentId,
        }),
      ),
      as((tx) => tx.select().from(storeAccounts)),
      as((tx) => tx.select().from(agentConversations)),
      as((tx) => tx.update(events).set({ status: "cancelled" })),
      as((tx) => tx.update(eventSessions).set({ seatsTaken: 0 })),
      as((tx) => tx.update(stores).set({ name: "x" })),
    ];
    for (const outcome of await Promise.all(attempts.map(code))) {
      expect(outcome).toBe("FORBIDDEN");
    }
    expect(await code(setBooking(id, { status: "confirmed" }))).toBe(
      "STATUS_NOT_ALLOWED",
    );
    expect(await code(setBooking(id, { cancelReason: "x" }))).toBe(
      "BOOKING_IMMUTABLE",
    );
    expect(await code(setBooking(id, { totalMinor: 5 }))).toBe(
      "PAYMENT_NOT_ALLOWED",
    );
  }, 20_000);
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

  test("deleting an event removes only cancelled bookings without payments", async () => {
    const guest = await a.customer("delete-unpaid");
    const { eventId, first, second } = await a.newEvent("delete-unpaid", 5);
    const book = (sessionId: string) =>
      createBooking(guest, guest.accountId, { sessionId, seats: 1, note: "" });
    const one = await book(first.sessionId);
    const two = await book(second.sessionId);
    await cancelBooking(guest, one.id, { reason: "", requestRefund: false });
    expect(await code(deleteEvent(a.staff, eventId))).toBe(
      "bookings_session_fk",
    );
    expect(await getMyBooking(guest, { id: one.id })).toMatchObject({
      status: "cancelled",
    });
    await cancelEvent(a.staff, eventId, "");
    expect(await code(deleteEvent(guest, eventId))).toBe("NOT_FOUND");
    await deleteEvent(a.staff, eventId);
    expect(await getMyBooking(guest, { id: one.id })).toBeNull();
    expect(await getMyBooking(guest, { id: two.id })).toBeNull();
  });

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

describe("assistant quotas", () => {
  test("one customer allowance spans stores and cannot be edited directly", async () => {
    const first = await a.customer("quota");
    const second = await b.customer("quota");
    const admit = (tenant: typeof first) =>
      admitAssistant({ tenant, agent: "support" });
    const slots = await Promise.all([admit(first), admit(second)]);
    expect(slots.filter((slot) => slot.release)).toHaveLength(1);
    expect(slots.find((slot) => slot.denied)?.denied).toContain("finish");
    await expect(
      admitAssistant({ tenant: first, agent: "event" }),
    ).rejects.toThrow();
    await expect(
      withTenant(first, (tx) =>
        tx.execute(sql`delete from app.assistant_usage`),
      ),
    ).rejects.toThrow();
    await slots.find((slot) => slot.release)?.release?.();
    for (let i = 1; i < 10; i++) {
      const next = await admit(second);
      expect(next.release).toBeDefined();
      await next.release?.();
    }
    expect((await admit(first)).denied).toContain("minute");
  });

  test("staff have two slots and a stale release cannot clear a newer one", async () => {
    const admit = () => admitAssistant({ tenant: a.staff, agent: "event" });
    const first = await admit();
    const second = await admit();
    expect(first.release).toBeDefined();
    expect(second.release).toBeDefined();
    expect((await admit()).denied).toContain("finish");
    await first.release?.();
    const third = await admit();
    expect(third.release).toBeDefined();
    await first.release?.();
    expect((await admit()).denied).toContain("finish");
    await second.release?.();
    await third.release?.();
  });
});
