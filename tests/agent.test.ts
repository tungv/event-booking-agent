/** What the assistant's tools and prompt give the model, without a model. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ModelMessage } from "ai";
import { billed } from "@/agent/cost";
import { createSupportAgent } from "@/agent/support-agent";
import { startTrace } from "@/agent/trace";
import { listBookingActivity } from "@/data/booking-activity";
import { getMyBooking } from "@/data/bookings";
import { getConversation, listConversations } from "@/data/traces";
import { withPayments } from "@/db/client";
import { payments, shopifyConnections } from "@/db/schema";
import { fakeShopify } from "@/shopify/fake";
import { scriptedModel } from "../evals/scripted";
import {
  createWorld,
  destroyWorlds,
  type Given,
  type World,
} from "../evals/world";

process.env.TOOL_APPROVAL_SECRET ??= "only-for-tests-".repeat(3);

let world: World;
const shops: string[] = [];
beforeAll(async () => {
  world = await createWorld([
    { event: "coffee", session: 0, seats: 2 },
    { event: "coffee", session: 2, seats: 2, paid: true, cancelled: true },
  ]);
});
afterAll(() => destroyWorlds([world.store.id, ...shops]));

describe("searching events", () => {
  async function find(query?: string) {
    const agent = createSupportAgent({
      ...world.customer,
      store: world.store,
      chatId: "chat",
      sent: [],
    });
    const result = await agent.tools.searchEvents.execute?.(
      { query },
      { toolCallId: "call", messages: [], context: undefined },
    );
    if (!result || !("events" in result)) throw new Error("It didn't search.");
    return { ...result, slugs: result.events.map(({ slug }) => slug) };
  }

  test("finds a title without its accents", async () => {
    const { slugs, hint } = await find("pho class");
    expect(slugs).toEqual(["pho"]);
    expect(hint).toBeUndefined();
  });

  test("lists other events when nothing matches, and says so", async () => {
    const { slugs, hint } = await find("yoga");
    expect(slugs).toHaveLength(4);
    expect(hint).toContain('Nothing matched "yoga"');
  });

  test("lists everything without a query", async () => {
    const { slugs, hint } = await find();
    expect(slugs).toHaveLength(4);
    expect(hint).toBeUndefined();
  });
});

test("customers share everything up to their first message", async () => {
  const promptFor = async (customerName: string) => {
    const model = scriptedModel([{ say: "Hello." }]);
    const { store, customer } = world;
    const sent = ["2027-01-08T02:00Z", "2027-01-08T03:30Z"].map(
      (time) => new Date(time),
    );
    const context = { ...customer, store, customerName, chatId: "chat", sent };
    await createSupportAgent(context, model).generate({
      messages: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello." },
        { role: "user", content: "What's on?" },
      ],
    });
    const [{ prompt, providerOptions }] = model.doGenerateCalls;
    expect(providerOptions?.gateway).toMatchObject({
      sessionId: "chat",
      caching: "auto",
      disallowPromptTraining: true,
    });
    return prompt;
  };
  const [casey, linh] = await Promise.all(["Casey", "Linh"].map(promptFor));
  // After one difference, nothing comes from the provider's cache anymore.
  expect(casey[0]).toEqual(linh[0]);
  expect(JSON.stringify(casey[0])).not.toMatch(/Casey|Sent:/);
  const said = (time: string, text: string) => ({
    role: "user",
    content: [
      {
        text: `<context>\nThe customer's name: Casey\nSent: Fri, 8 Jan 2027, ${time}\n</context>`,
      },
      { text },
    ],
  });
  expect(casey[1]).toMatchObject(said("9:00 am", "Hi"));
  expect(casey[3]).toMatchObject(said("10:30 am", "What's on?"));
});

describe("after a card is declined", () => {
  const dinner = () => ({
    tool: "bookSeats",
    input: { sessionId: world.sessionId("dinner", 0), seats: 2 },
  });
  const about = (tool: string, input: object = {}) => ({
    tool,
    input: { reference: world.given[0], ...input },
  });
  const cancel = () => about("cancelBooking", { requestRefund: false });
  type Call = ReturnType<typeof dinner | typeof about>;

  /** Declines the first card. Returns what the model gets for the second call. */
  async function decline(
    [first, second]: [Call, Call],
    { reason, then }: { reason?: string; then?: string } = {},
  ) {
    const messages: ModelMessage[] = [{ role: "user", content: "Go" }];
    const { store, customer } = world;
    const context = { ...customer, store, chatId: "chat", sent: [new Date()] };
    const reply = async (...steps: Parameters<typeof scriptedModel>[0]) => {
      const agent = createSupportAgent(context, scriptedModel(steps));
      const result = await agent.generate({ messages });
      messages.push(...result.responseMessages);
      return {
        said: JSON.stringify(result.responseMessages),
        cards: result.content
          .filter((part) => part.type === "tool-approval-request")
          .filter((part) => !part.isAutomatic),
      };
    };
    const [{ approvalId }] = (await reply(first)).cards;
    messages.push({
      role: "tool",
      content: [
        { type: "tool-approval-response", approvalId, approved: false, reason },
      ],
    });
    if (then) {
      await reply({ say: "OK." });
      messages.push({ role: "user", content: then });
    }
    const { cards, said } = await reply(second, { say: "OK." });
    return { cards: cards.length, said };
  }

  test.each([
    ["booking", dinner],
    [
      "changing",
      () => about("changeBooking", { sessionId: world.sessionId("coffee", 1) }),
    ],
    ["cancelling", cancel],
    ["a refund", () => about("requestRefund", { reference: world.given[1] })],
  ])("%s: the model can't put up the same one", async (_, call) => {
    const { cards, said } = await decline([call(), call()]);
    expect(cards).toBe(0);
    expect(said).toContain("the customer saw this card and said no");
  });

  test("not with another number of seats either", async () => {
    const fewer = { ...dinner(), input: { ...dinner().input, seats: 1 } };
    expect((await decline([dinner(), fewer])).cards).toBe(0);
  });

  test("not with the reference written another way either", async () => {
    const reference = ` ${world.given[0].toLowerCase()}`;
    const again = about("cancelBooking", { reference, requestRefund: false });
    expect((await decline([cancel(), again])).cards).toBe(0);
  });

  test("it can ask about something else they wanted", async () => {
    expect((await decline([dinner(), cancel()])).cards).toBe(1);
    const coffee = {
      ...dinner(),
      input: { sessionId: world.sessionId("coffee", 1), seats: 2 },
    };
    expect((await decline([dinner(), coffee])).cards).toBe(1);
  });

  test("it can if they said what to change", async () => {
    const reason = "Make it 3 seats";
    expect((await decline([dinner(), dinner()], { reason })).cards).toBe(1);
  });

  test("it can if they ask again", async () => {
    const then = "Go ahead after all";
    expect((await decline([dinner(), dinner()], { then })).cards).toBe(1);
  });
});

describe("an event that's sold in Shopify", () => {
  type Shown = {
    reference: string;
    seats: number;
    total: string;
    status: string;
    payment: string;
    refunded?: string;
    checkout?: {
      status: string;
      payBy?: string;
      payLink?: string;
      payAt?: string;
    };
  };
  type Output = {
    error?: string;
    hint?: string;
    events?: { slug: string; price: string }[];
    booking?: Shown;
    bookings?: Shown[];
  };

  /** A store of its own, that sells the coffee workshop in Shopify. */
  async function open(...given: Given[]) {
    const world = await createWorld(given, ["coffee"]);
    const { store, customer } = world;
    shops.push(store.id);
    const shop = fakeShopify(store.id);
    const agent = (...steps: Parameters<typeof scriptedModel>[0]) =>
      createSupportAgent(
        { ...customer, store, chatId: "chat", sent: [new Date()] },
        scriptedModel(steps),
      );
    /** Has the model call a tool. Confirms the card, if there is one. */
    async function call(tool: string, input: object = {}) {
      const messages: ModelMessage[] = [{ role: "user", content: "Go" }];
      const step = async () => {
        const steps = [{ tool, input }, { say: "OK." }];
        // The second time it only has to answer.
        const said = messages.length > 1 ? steps.slice(1) : steps;
        const result = await agent(...said).generate({ messages });
        messages.push(...result.responseMessages);
        return result.content
          .filter((part) => part.type === "tool-approval-request")
          .filter((part) => !part.isAutomatic);
      };
      const [card] = await step();
      const refusal = card ? "" : JSON.stringify(messages.slice(1));
      const confirm = async () => {
        if (card) {
          const { approvalId } = card;
          messages.push({
            role: "tool",
            content: [
              { type: "tool-approval-response", approvalId, approved: true },
            ],
          });
          await step();
        }
        const outputs = messages
          .flatMap(({ role, content }) => (role === "tool" ? content : []))
          .filter((part) => part.type === "tool-result")
          .flatMap(({ output }) =>
            output.type === "json" ? [output.value as Output] : [],
          );
        if (outputs.length !== 1) throw new Error("It has no single result.");
        return outputs[0];
      };
      return { card: card?.reason, refusal, confirm };
    }
    const look = async () =>
      (await (await call("listMyBookings")).confirm()).bookings ?? [];
    const book = (seats: number, ...sessions: number[]) => {
      const [sessionId, ...moreSessionIds] = sessions.map((n) =>
        world.sessionId("coffee", n),
      );
      return call("bookSeats", { sessionId, moreSessionIds, seats });
    };
    return { world, shop, call, look, book };
  }

  const drafts = (shop: ReturnType<typeof fakeShopify>) =>
    [...shop.draftOrders.values()].sort((a, b) =>
      a.invoiceUrl.localeCompare(b.invoiceUrl),
    );

  test("costs what the shop asks, and the others what they did", async () => {
    const { call, shop } = await open();
    const prices = async () => {
      const { events = [] } = await (await call("searchEvents")).confirm();
      return Object.fromEntries(events.map((e) => [e.slug, e.price]));
    };
    expect(await prices()).toMatchObject({
      coffee: "₫520,000 per seat, before any discount",
      pho: "₫850,000",
    });
    shop.fail("getVariant");
    expect(await prices()).toMatchObject({ coffee: "Price shown at checkout" });
  });

  test("a confirmed assistant booking and Shopify settlement have separate sources", async () => {
    const { world, book, look, shop } = await open();
    const pending = await book(2, 1);
    expect(await world.bookings()).toEqual([]);
    const { bookings = [] } = await pending.confirm();
    const { reference } = bookings[0];
    const made = await getMyBooking(world.customer.tenant, { reference });
    if (!made) throw new Error("Missing booking");
    const history = () => listBookingActivity(world.staff.tenant, [made.id]);
    await look();
    expect(await history()).toMatchObject([
      { source: "support", changes: { created: true, seats: 2 } },
    ]);
    const draft = drafts(shop).find(({ lines }) =>
      lines.some((line) => line.bookingReference === reference),
    );
    shop.pay(draft?.draftOrderId ?? "");
    await withPayments(world.store.id, (tx) =>
      tx.update(payments).set({ checkedAt: new Date(Date.now() - 60000) }),
    );
    await look();
    expect(await history()).toMatchObject([
      { source: "shopify", changes: { payment: "paid" } },
      { source: "support", changes: { created: true } },
    ]);
  });

  test("has a card without a total, and then a link to pay", async () => {
    const { book, shop } = await open();
    const { card, confirm } = await book(2, 1);
    expect(card).toStartWith("Book 2 seats for Phin coffee workshop, ");
    expect(card).toEndWith(
      ". ₫520,000 per seat, before any discount. You pay at checkout right after this, within 30 minutes, or the seats are released.",
    );
    expect(card).not.toContain("Total");
    // Asking made nothing, apart from the neighbour's.
    expect(drafts(shop)).toHaveLength(1);

    const { bookings = [] } = await confirm();
    expect(bookings).toHaveLength(1);
    const [{ reference, total, status, payment, checkout }] = bookings;
    expect({ total, status, payment }).toEqual({
      total: "Only known at checkout",
      status: "pending",
      payment: "unpaid",
    });
    const draft = drafts(shop).find(({ lines }) =>
      lines.some((line) => line.bookingReference === reference),
    );
    expect(checkout).toEqual({
      status: "Waiting for payment",
      payBy: expect.stringMatching(/^\d{1,2}:\d{2}\s[ap]m$/),
      payLink: draft?.invoiceUrl,
    });
  });

  test("never looks free when the price isn't known", async () => {
    const { book, shop } = await open();
    shop.fail("getVariant");
    const { card } = await book(1, 1);
    expect(card).toContain(". Price shown at checkout. You pay at checkout");
    expect(card).not.toContain("Free");
  });

  test("still counts as booked when there's no link yet", async () => {
    const { book, shop, look } = await open();
    shop.fail("createDraftOrder");
    const { bookings = [] } = await (await book(1, 1)).confirm();
    expect(bookings[0].checkout).toEqual({
      status: "Waiting for payment",
      payBy: expect.any(String),
      payAt: "The booking's page. There's no link yet",
    });
    expect(await look()).toHaveLength(1);
  });

  test("has one link for dates booked together, also once one is cancelled", async () => {
    const { book, call, look } = await open();
    const { card, confirm } = await book(1, 0, 1, 2);
    expect(card).toContain("on each of 3 dates");
    expect(card).toContain("₫520,000 per seat");
    const { bookings = [] } = await confirm();
    const [first, ...others] = bookings;
    expect(first.checkout?.payLink).toBeString();
    expect(others.map(({ checkout }) => checkout)).toEqual(
      others.map(() => ({
        status: "Waiting for payment",
        payBy: first.checkout?.payBy,
        payAt: `Together with ${first.reference}`,
      })),
    );

    const { hint, booking } = await (
      await call("cancelBooking", {
        reference: first.reference,
        requestRefund: false,
      })
    ).confirm();
    expect(booking?.checkout).toBeUndefined();
    expect(hint).toContain("still have to be paid, with a new link");
    const links = (await look()).flatMap((b) => b.checkout?.payLink ?? []);
    expect(links).toHaveLength(1);
    expect(links).not.toContain(first.checkout?.payLink as string);
  });

  test("is refused, and not a fault, when the store can't take payments", async () => {
    const { world, book } = await open();
    await withPayments(world.store.id, (tx) =>
      tx.update(shopifyConnections).set({ status: "disconnected" }),
    );
    const { card, refusal } = await book(1, 1);
    expect(card).toBeUndefined();
    expect(refusal).toContain("the store can't take payments");
    expect(refusal).not.toContain("failed on our side");
    expect(await world.bookings()).toEqual([]);
  });

  test("a lookup says what became of each payment", async () => {
    const { world, look, call } = await open(
      { event: "coffee", session: 0, seats: 1 },
      { event: "coffee", session: 1, seats: 2, paid: true },
      { event: "coffee", session: 2, seats: 3, expired: true },
      { event: "coffee", session: 2, seats: 1, cancelled: true },
      { event: "dinner", session: 0, seats: 1 },
    );
    const [open_, paid, expired, cancelled, dinner] = world.given;
    const of = async (reference: string) =>
      (await look()).find((b) => b.reference === reference);
    expect(await of(open_)).toMatchObject({
      payment: "unpaid",
      checkout: { status: "Waiting for payment", payLink: expect.any(String) },
    });
    const { checkout, ...rest } = (await of(paid)) ?? {};
    expect(rest).toMatchObject({ payment: "paid", total: "₫936,000" });
    expect(checkout).toBeUndefined();
    expect(await of(expired)).toMatchObject({
      status: "cancelled",
      total: "Nothing was paid",
      checkout: { status: "Not paid in time, so the seats are released" },
    });
    // They cancelled it themselves.
    expect((await of(cancelled))?.checkout).toBeUndefined();
    // One that the store arranges payment for.
    expect(await of(dinner)).toMatchObject({ total: "₫1,200,000" });
    expect((await of(dinner))?.checkout).toBeUndefined();

    const { card, confirm } = await call("cancelBooking", {
      reference: paid,
      requestRefund: true,
    });
    expect(card).toEndWith(
      " and ask for ₫936,000 back. If the store approves it, it goes back the way you paid.",
    );
    expect((await confirm()).booking).toMatchObject({
      status: "cancelled",
      payment: "refund_requested",
    });
  });

  test("a lookup asks Shopify whether it was paid in the meantime", async () => {
    const { world, shop, look } = await open({
      event: "coffee",
      session: 1,
      seats: 2,
    });
    const [reference] = world.given;
    const draft = drafts(shop).find(({ lines }) =>
      lines.some((line) => line.bookingReference === reference),
    );
    shop.pay(draft?.draftOrderId ?? "");
    await withPayments(world.store.id, (tx) =>
      tx.update(payments).set({ checkedAt: new Date(Date.now() - 60_000) }),
    );
    const [booking] = await look();
    expect(booking).toMatchObject({ payment: "paid", total: "₫1,040,000" });
    expect(booking.checkout).toBeUndefined();
  });

  test("can change its seats before it's paid, with a new link", async () => {
    const { world, shop, look, call } = await open({
      event: "coffee",
      session: 1,
      seats: 2,
    });
    const [reference] = world.given;
    const [before] = await look();
    const change = () => call("changeBooking", { reference, seats: 4 });

    const { card, confirm } = await change();
    expect(card).toEndWith(
      ` You still pay at checkout, by ${before.checkout?.payBy}, or the seats are released.`,
    );
    // It can't be paid for by an old link, so it doesn't change.
    shop.fail("deleteDraftOrder");
    expect((await confirm()).error).toContain("can't take payments right now");
    expect((await look())[0].seats).toBe(2);

    shop.recover();
    const { booking } = await (await change()).confirm();
    expect(booking).toMatchObject({ seats: 4, payment: "unpaid" });
    expect(booking?.checkout?.payLink).toBeString();
    expect(booking?.checkout?.payLink).not.toBe(before.checkout?.payLink);
  });

  test("instructions depend on the store, and not on the customer", async () => {
    const promptFor = async ({ store, customer }: World, name: string) => {
      const model = scriptedModel([{ say: "Hello." }]);
      await createSupportAgent(
        {
          ...customer,
          store: { ...store, name: "Store" },
          customerName: name,
          chatId: "chat",
          sent: [new Date()],
        },
        model,
      ).generate({ messages: [{ role: "user", content: "Hi" }] });
      return JSON.stringify(model.doGenerateCalls[0].prompt[0]);
    };
    const shop = (await open()).world;
    const inShopify = await promptFor(shop, "Casey");
    expect(await promptFor(shop, "Linh")).toBe(inShopify);
    expect(inShopify).toContain("paid for at checkout");
    // A store that can't take payments there is like one without a shop.
    await withPayments(shop.store.id, (tx) =>
      tx.update(shopifyConnections).set({ status: "disconnected" }),
    );
    expect(await promptFor(shop, "Casey")).not.toContain("checkout");
    const elsewhere = await promptFor(world, "Casey");
    expect(elsewhere).not.toMatch(/checkout|payLink/);
    expect(elsewhere).toContain(
      "The store arranges payment outside this app, so you can't take payments.",
    );
  });

  test("the trace keeps that there was a link, but not the link", async () => {
    const { world, shop } = await open({
      event: "coffee",
      session: 1,
      seats: 2,
    });
    const { store, customer } = world;
    const chatId = crypto.randomUUID();
    const model = scriptedModel([
      { tool: "listMyBookings", input: {} },
      // It's told not to, but models do.
      { say: `Pay here: ${drafts(shop)[0].invoiceUrl}.` },
    ]);
    const trace = startTrace({
      agent: "support",
      tenant: customer.tenant,
      accountId: customer.accountId,
      person: { name: "Casey", storeName: store.name },
      chatId,
      model,
      lastMessage: { role: "user", parts: [{ type: "text", text: "Paid?" }] },
    });
    const context = { ...customer, store, chatId, sent: [new Date()] };
    await createSupportAgent(context, model, trace).generate({
      messages: [{ role: "user", content: "Paid?" }],
    });
    await trace.close();
    const [{ id }] = await listConversations(customer.tenant, {});
    const saved = JSON.stringify(await getConversation(customer.tenant, id));
    expect(saved).toContain("Waiting for payment");
    expect(saved).toContain("[payLink, ");
    expect(saved).toContain("Pay here: [payLink]");
    for (const { invoiceUrl } of drafts(shop)) {
      expect(saved).not.toContain(invoiceUrl);
    }
  });
});

test("only a cost that AI Gateway reports counts as one", () => {
  expect(billed({ gateway: { cost: "0.00001983" } })).toBe(0.00001983);
  expect(billed({ gateway: { cost: "0" } })).toBe(0);
  // With a provider key of our own, the provider sends the bill.
  expect(billed({ gateway: { cost: "0", marketCost: "0.002" } })).toBe(0.002);
  expect(billed({ gateway: { cost: "0.003", marketCost: "0.002" } })).toBe(
    0.003,
  );
  expect(billed({ gateway: { cost: "" } })).toBeUndefined();
  expect(billed({ gateway: { generationId: "gen_1" } })).toBeUndefined();
  expect(billed({ anthropic: {} })).toBeUndefined();
  expect(billed()).toBeUndefined();
});
