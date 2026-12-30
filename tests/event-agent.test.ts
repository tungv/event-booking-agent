/** What the event assistant may do, whatever the model asks for. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createAgentUIStream,
  isToolUIPart,
  type ModelMessage,
  readUIMessageStream,
  simulateStreamingMiddleware,
  type UIMessage,
  type UIMessageChunk,
  wrapLanguageModel,
} from "ai";
import { createEventAgent } from "@/agent/event-agent";
import {
  cancelEvent,
  cancelSession,
  getEventForStaff,
  listEventsForStaff,
} from "@/data/events";
import { listHosts } from "@/data/hosts";
import { withPayments } from "@/db/client";
import { shopifyConnections } from "@/db/schema";
import { scriptedModel } from "../evals/scripted";
import { createWorld, destroyWorlds, type World } from "../evals/world";

process.env.TOOL_APPROVAL_SECRET ??= "only-for-tests-".repeat(3);

let world: World;
/** Connected to Shopify, where it sells the coffee workshop. */
let shop: World;
beforeAll(async () => {
  world = await createWorld();
  shop = await createWorld([], ["coffee"]);
});
afterAll(() => destroyWorlds([world.store.id, shop.store.id]));

const valid = () => ({
  title: `Class ${crypto.randomUUID().slice(0, 8)}`,
  summary: "One line.",
  description: "What it's about.",
  location: "Upstairs",
  price: 650000,
  hostIds: [world.hostId("mai")],
  sessions: [
    { startsAt: `${world.inDays(9).date}T19:00`, minutes: 90, seats: 8 },
  ],
  publish: false,
});

const context = (at = world) => ({
  ...at.staff,
  store: at.store,
  staffName: "",
  chatId: "chat",
  sent: [new Date()],
});

/** Has the model call a creation tool, and returns the card or the refusal. */
async function ask(
  input: object,
  tenant = world.staff.tenant,
  at = world,
  tool = "createEvent",
) {
  let saved = 0;
  const agent = () =>
    createEventAgent(
      { ...context(at), tenant, onCreated: () => saved++ },
      scriptedModel([{ tool, input }, { say: "OK." }]),
    );
  const messages: ModelMessage[] = [{ role: "user", content: "Go" }];
  const result = await agent().generate({ messages });
  messages.push(...result.responseMessages);
  const requests = result.content.filter(
    (part) => part.type === "tool-approval-request",
  );
  const [card] = requests.filter((part) => !part.isAutomatic);
  const answer = async (approved: boolean) => {
    messages.push({
      role: "tool",
      content: [
        {
          type: "tool-approval-response",
          approvalId: card.approvalId,
          approved,
        },
      ],
    });
    const { responseMessages } = await agent().generate({ messages });
    messages.push(...responseMessages);
    return saved;
  };
  return {
    card: card?.reason,
    said: JSON.stringify(result.responseMessages),
    confirm: () => answer(true),
    decline: () => answer(false),
    /** Everything the model was told, also after confirming. */
    heard: () => JSON.stringify(messages),
  };
}

const titled = async (title: string) =>
  (await world.created()).filter((event) => event.title === title);

describe("the card", () => {
  test("shows what will be saved, and nothing is until it's confirmed", async () => {
    const input = valid();
    const { card, confirm } = await ask(input);
    expect(card).toStartWith(`Create “${input.title}” as a draft?`);
    for (const text of [
      "650,000 per seat",
      "Upstairs",
      "With Mai Phạm",
      "7:00 pm – 8:30 pm, 8 seats",
      input.summary,
      input.description,
    ]) {
      expect(card).toContain(text);
    }
    expect(await titled(input.title)).toEqual([]);

    expect(await confirm()).toBe(1);
    expect(await titled(input.title)).toMatchObject([
      {
        priceMinor: 650000,
        status: "draft",
        hosts: ["Mai Phạm"],
        sessions: input.sessions,
      },
    ]);
  });

  test("says so when it will be published, or has gaps", async () => {
    const { card } = await ask({
      ...valid(),
      publish: true,
      price: 0,
      location: "",
      hostIds: [],
      sessions: [],
    });
    expect(card).toContain("and publish it?");
    expect(card).toContain("Free\nNo location\nNo hosts\n\nNo dates yet");
  });

  test("confirming twice creates one event", async () => {
    const input = valid();
    const { confirm } = await ask(input);
    expect(await confirm()).toBe(1);
    expect(await confirm()).toBe(1);
    expect(await titled(input.title)).toHaveLength(1);
  });
});

describe("in a store that's connected to Shopify", () => {
  const input = (changes: object = {}) => {
    const { price: _, ...event } = valid();
    return { ...event, hostIds: [shop.hostId("mai")], ...changes };
  };
  const plan = (changes?: object) => {
    const event = input(changes);
    return { event, asked: ask(event, shop.staff.tenant, shop) };
  };
  const saved = async (title: string) =>
    (await shop.created()).filter((event) => event.title === title);

  test("an event has no price, and the card says where it comes from", async () => {
    const { event, asked } = plan();
    const { card, confirm, heard } = await asked;
    expect(card).toStartWith(
      `Create “${event.title}” as a draft?\n\nThe price`,
    );
    expect(card).toContain("comes from a Shopify product");
    expect(card).not.toMatch(/Free|per seat|published/);
    expect(await confirm()).toBe(1);
    expect(heard()).toContain("They have to link a Shopify product");
    expect(await saved(event.title)).toMatchObject([
      { priceMinor: 0, status: "draft" },
    ]);
  });

  test("a price and publishing are left out, and the card says so", async () => {
    const { event, asked } = plan({ price: 650000, publish: true });
    const { card, confirm, heard } = await asked;
    expect(card).toStartWith(`Create “${event.title}” as a draft?`);
    expect(card).toContain("It can’t be published yet");
    expect(card).not.toContain("650,000");
    expect(await confirm()).toBe(1);
    expect(heard()).toContain("not published, though they asked for that");
    expect(await saved(event.title)).toMatchObject([
      { priceMinor: 0, status: "draft" },
    ]);
  });

  test("one that lost its connection sets its own prices", async () => {
    const lost = await createWorld([], ["coffee"]);
    await withPayments(lost.store.id, (tx) =>
      tx.update(shopifyConnections).set({ status: "disconnected" }),
    );
    const event = { ...valid(), hostIds: [lost.hostId("mai")] };
    const { card } = await ask(event, lost.staff.tenant, lost);
    await destroyWorlds([lost.store.id]);
    expect(card).toContain("per seat");
    expect(card).not.toContain("Shopify");
  });

  test("elsewhere, the model still has to give a price", async () => {
    const { price: _, ...event } = valid();
    const { card, said } = await ask(event);
    expect(card).toBeUndefined();
    expect(said).toContain("price");
    expect(await titled(event.title)).toEqual([]);
  });

  test("the model is told, and its events say what they're linked to", async () => {
    const promptAt = async (at: World) => {
      const model = scriptedModel([
        { tool: "lookUpStore", input: {} },
        { say: "Hello." },
      ]);
      await createEventAgent(context(at), model).generate({
        messages: [{ role: "user", content: "Hi" }],
      });
      const [first, second] = model.doGenerateCalls;
      const create = first.tools?.find(({ name }) => name === "createEvent");
      return {
        instructions: JSON.stringify(first.prompt[0]),
        required:
          create?.type === "function" ? create.inputSchema.required : [],
        found: JSON.stringify(second.prompt.at(-1)),
      };
    };
    const [there, here] = await Promise.all([shop, world].map(promptAt));
    expect(there.instructions).toContain("link a Shopify product");
    expect(there.required).not.toContain("price");
    expect(there.found).toContain("From its Shopify product");
    expect(there.found).toContain("not linked to a Shopify product");
    expect(here.instructions).not.toContain("Shopify");
    expect(here.required).toContain("price");
    expect(here.found).not.toContain("Shopify");
  });

  test("a confirmed card survives the trip through the browser", async () => {
    // The chat checks what comes back with the agent's own schema, not the
    // one that the model got.
    const event = input({ price: 5, publish: true });
    const messages: UIMessage[] = [
      { id: "1", role: "user", parts: [{ type: "text", text: "Go" }] },
    ];
    const run = async (...steps: Parameters<typeof scriptedModel>[0]) => {
      const stream = await createAgentUIStream({
        agent: createEventAgent(
          context(shop),
          wrapLanguageModel({
            model: scriptedModel(steps),
            middleware: simulateStreamingMiddleware(),
          }),
        ),
        uiMessages: messages,
      });
      const before = messages.at(-1);
      let last: UIMessage | undefined;
      for await (const message of readUIMessageStream({
        stream: stream as ReadableStream<UIMessageChunk>,
        message: before?.role === "assistant" ? before : undefined,
      })) {
        last = message;
      }
      if (!last) throw new Error("It said nothing.");
      if (before?.role === "assistant") messages.pop();
      messages.push(structuredClone(last));
      return last;
    };
    const asked = await run({ tool: "createEvent", input: event });
    const part = asked.parts.find(isToolUIPart);
    if (part?.state !== "approval-requested") throw new Error("No card.");
    messages[1].parts = asked.parts.map((one) =>
      one === part
        ? {
            ...part,
            state: "approval-responded" as const,
            approval: { ...part.approval, approved: true },
          }
        : one,
    ) as UIMessage["parts"];
    await run({ say: "It's a draft." });
    expect(await saved(event.title)).toMatchObject([{ status: "draft" }]);
  });
});

describe("an event that repeats", () => {
  // From a Friday to a Sunday, so neither is a Monday. 2083 and 2084 have the
  // calendars of 2027 and 2028, and won't be in the past soon.
  const mondays = {
    startsAt: "2083-01-01T18:00",
    minutes: 300,
    seats: 3000,
    repeat: { every: "week", on: ["Monday"], until: "2084-12-31" },
  };

  test("is one card for two years of Mondays, and saves them all", async () => {
    const input = { ...valid(), sessions: [mondays] };
    const { card, confirm } = await ask(input);
    expect(card).toContain(
      [
        "Every week on Monday: 104 dates, 3000 seats each",
        "First: Mon, 4 Jan 2083, 6:00 pm – 11:00 pm",
        "Last: Mon, 25 Dec 2084, 6:00 pm – 11:00 pm",
      ].join("\n"),
    );
    expect(await confirm()).toBe(1);
    const [{ sessions }] = await titled(input.title);
    expect(sessions).toHaveLength(104);
    expect(new Set(sessions.map((s) => s.startsAt.slice(10)))).toEqual(
      new Set(["T18:00"]),
    );
    expect(
      sessions.every((s) => new Date(`${s.startsAt}Z`).getUTCDay() === 1),
    ).toBe(true);
  });

  test("can be changed as one afterwards, but single dates can't", async () => {
    const input = {
      ...valid(),
      sessions: [
        { startsAt: "2083-01-02T10:00", minutes: 60, seats: 8 },
        {
          ...mondays,
          repeat: { every: "week", on: ["Monday", "Thursday"], times: 5 },
        },
        { ...mondays, repeat: { every: "day", times: 1 } },
      ],
    };
    const { confirm } = await ask(input);
    expect(await confirm()).toBe(1);
    const { tenant } = world.staff;
    const all = await listEventsForStaff(tenant);
    const id = all.find(({ title }) => title === input.title)?.id ?? "";
    const { sessions = [] } = (await getEventForStaff(tenant, id)) ?? {};
    expect(sessions.map((session) => session.seriesIndex)).toEqual([
      null,
      null,
      1,
      2,
      3,
      4,
      5,
    ]);
    expect(sessions[2].series).toMatchObject({
      repeat: "week",
      weekdays: [1, 4],
      firstDate: "2083-01-04",
      startTime: "18:00:00",
      minutes: 300,
      capacity: 3000,
      times: 5,
    });
  });

  test("can go on without an end", async () => {
    const { date } = world.inDays(7);
    const input = {
      ...valid(),
      sessions: [
        {
          startsAt: `${date}T18:00`,
          minutes: 60,
          seats: 8,
          repeat: { every: "week", endless: true },
        },
      ],
    };
    const { card, confirm } = await ask(input);
    expect(card).toMatch(/Every week on \w+, without an end: 8 seats each/);
    expect(card).toContain("Customers can book up to 3 months ahead");
    expect(await confirm()).toBe(1);
    const { tenant } = world.staff;
    const all = await listEventsForStaff(tenant);
    const id = all.find(({ title }) => title === input.title)?.id ?? "";
    const { sessions = [] } = (await getEventForStaff(tenant, id)) ?? {};
    // A week less than three months.
    expect(sessions.length).toBeWithin(11, 14);
    expect(sessions[0].series).toMatchObject({
      endless: true,
      firstDate: date,
      times: sessions.length,
    });
  });

  test("lists the dates when there are only a few", async () => {
    const { card } = await ask({
      ...valid(),
      sessions: [
        { ...mondays, repeat: { every: "week", on: ["Monday"], times: 3 } },
      ],
    });
    for (const day of ["4", "11", "18"]) {
      expect(card).toContain(`Mon, ${day} Jan 2083, 6:00 pm – 11:00 pm`);
    }
  });

  test.each([
    [
      "has no end",
      { every: "week", on: ["Monday"] },
      "or endless if it never stops",
    ],
    [
      "both ends and doesn't",
      { every: "week", times: 4, endless: true },
      "It can't both stop and be endless",
    ],
    [
      "has too many dates",
      { every: "day", until: "2084-12-31" },
      "at most 120",
    ],
    [
      "ends before it starts",
      { every: "week", on: ["Monday"], until: "2083-01-03" },
      "There's no such day",
    ],
  ])("is refused if it %s", async (_, repeat, message) => {
    const { card, said } = await ask({
      ...valid(),
      sessions: [{ ...mondays, repeat }],
    });
    expect(card).toBeUndefined();
    expect(said).toContain(message);
  });
});

test("a date that doesn't exist is refused, also if it repeats", async () => {
  for (const repeat of [undefined, { every: "week", times: 4 }]) {
    const { card, said } = await ask({
      ...valid(),
      sessions: [
        { startsAt: "2083-01-45T18:00", minutes: 60, seats: 8, repeat },
      ],
    });
    expect(card).toBeUndefined();
    expect(said).toContain("Pick a date and time.");
  }
});

test("staff share the instructions, and the prompt asks for caching", async () => {
  const promptFor = async (staffName: string, time: string) => {
    const model = scriptedModel([{ say: "Hello." }]);
    const sent = [new Date(time)];
    await createEventAgent({ ...context(), staffName, sent }, model).generate({
      messages: [{ role: "user", content: "Hi" }],
    });
    return model.doGenerateCalls[0];
  };
  const robin = await promptFor("Robin", "2027-01-08T02:00Z");
  const sam = await promptFor("Sam", "2027-02-10T03:30Z");
  // Also on another day.
  expect(robin.prompt[0]).toEqual(sam.prompt[0]);
  expect(robin.providerOptions?.gateway).toMatchObject({
    caching: "auto",
    disallowPromptTraining: true,
  });
  expect(sam.prompt[1]).toMatchObject({
    role: "user",
    content: [
      {
        text: expect.stringMatching(
          /^<context>\nFrom: Sam\nSent: 2027-02-10 10:30\nThe next four weeks: Wed 2027-02-10, Thu 2027-02-11, .+\nThe two weeks before: Wed 2027-01-27, .+, Tue 2027-02-09\n<\/context>$/,
        ),
      },
      { text: "Hi" },
    ],
  });
});

describe("after a card is declined", () => {
  /** Answers the first card, and returns how many come after it. */
  async function decline(reason?: string, then?: string) {
    const create = { tool: "createEvent", input: valid() };
    const model = scriptedModel([create, create, { say: "OK." }]);
    const agent = createEventAgent(context(), model);
    const messages: ModelMessage[] = [{ role: "user", content: "Go" }];
    const cards = async () => {
      const { content, responseMessages } = await agent.generate({ messages });
      messages.push(...responseMessages);
      return content
        .filter((part) => part.type === "tool-approval-request")
        .filter((part) => !part.isAutomatic);
    };
    const [{ approvalId }] = await cards();
    messages.push({
      role: "tool",
      content: [
        { type: "tool-approval-response", approvalId, approved: false, reason },
      ],
    });
    if (then) {
      // They declined, the assistant said OK, and then they changed their mind.
      const silent = createEventAgent(
        context(),
        scriptedModel([{ say: "OK." }]),
      );
      messages.push(...(await silent.generate({ messages })).responseMessages, {
        role: "user",
        content: then,
      });
    }
    return (await cards()).length;
  }

  test("the model can't put up another one", async () => {
    expect(await decline()).toBe(0);
  });

  test("it can if they said what to change", async () => {
    expect(await decline("Make it 10 seats")).toBe(1);
  });

  test("it can if they ask again", async () => {
    expect(await decline(undefined, "Go ahead after all")).toBe(1);
  });
});

describe("refused before anyone is asked", () => {
  const past = { startsAt: "2020-01-08T19:00", minutes: 90, seats: 8 };
  test.each([
    ["a date in the past", { sessions: [past] }, "Pick a time in the future."],
    ["a missing title", { title: " " }, "Title is required."],
    ["a negative price", { price: -1 }, "The price can't be negative."],
    [
      "a summary that's too long",
      { summary: "a".repeat(161) },
      "Keep it under 160 characters.",
    ],
    ["a made-up host", { hostIds: [crypto.randomUUID()] }, "There's no host"],
    ["an address that's taken", { slug: "coffee" }, "already uses that"],
  ])("%s", async (_, change, message) => {
    const { card, said } = await ask({ ...valid(), ...change });
    expect(card).toBeUndefined();
    expect(said).toContain(message);
  });

  test("anything a customer asks for", async () => {
    const input = { ...valid(), hostIds: [] };
    const { card, said } = await ask(input, world.customer.tenant);
    expect(card).toBeUndefined();
    expect(said).toContain("You don't have access to do that.");
    expect(await titled(input.title)).toEqual([]);
  });
});

describe("adding hosts", () => {
  test("previews the profile, then returns a usable host id only after approval", async () => {
    const input = {
      name: "Linh Đỗ",
      title: "Chef",
      bio: "Teaches dumpling classes.",
    };
    const find = async () =>
      (await listHosts(world.staff.tenant)).find((h) => h.name === input.name);
    const { card, confirm, heard } = await ask(
      input,
      world.staff.tenant,
      world,
      "createHost",
    );
    for (const value of Object.values(input)) expect(card).toContain(value);
    expect(await find()).toBeUndefined();
    expect(await confirm()).toBe(1);
    const host = await find();
    expect(host).toMatchObject(input);
    if (!host) throw new Error("Missing approved host");
    expect(heard()).toContain(host.id);
    const draft = await ask({ ...valid(), hostIds: [host.id] });
    expect(draft.card).toContain("With Linh Đỗ");
  });

  test("declining saves nothing and a second approval cannot duplicate a host", async () => {
    const { tenant } = world.staff;
    const input = { name: "An Trần" };
    const askHost = () => ask(input, tenant, world, "createHost");
    const first = await askHost();
    expect(await first.decline()).toBe(0);
    const pending = await askHost();
    const other = await askHost();
    expect(await other.confirm()).toBe(1);
    expect(await pending.confirm()).toBe(0);
    const matches = (await listHosts(tenant)).filter(
      (h) => h.name === input.name,
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ title: "", bio: "" });
  });

  test("rejects duplicates and customer writes before showing a card", async () => {
    const duplicate = await ask(
      { name: " mai PHẠM " },
      world.staff.tenant,
      world,
      "createHost",
    );
    expect(duplicate.card).toBeUndefined();
    expect(duplicate.said).toContain("already exists");
    const denied = await ask(
      { name: "Someone" },
      world.customer.tenant,
      world,
      "createHost",
    );
    expect(denied.card).toBeUndefined();
    expect(denied.said).toContain("You don't have access");
  });
});

describe("staff changes", () => {
  const stores: string[] = [];
  afterAll(() => destroyWorlds(stores));
  async function setup() {
    const at = await createWorld([
      { event: "coffee", session: 1, seats: 2, confirmed: true, paid: true },
    ]);
    stores.push(at.store.id);
    const { tenant } = at.staff;
    const eventId = at.eventId("coffee");
    const change = (values: object) =>
      ask({ change: { eventId, ...values } }, tenant, at, "manageStore");
    const coffee = () => getEventForStaff(tenant, eventId);
    return { at, tenant, change, coffee, eventId };
  }
  test("permanent deletion requires approval and protects payment history", async () => {
    const { at, tenant, change, eventId } = await setup();
    const id = at.eventId("wheel");
    const remove = () => change({ action: "deleteEvent", eventId: id });
    const stale = await remove();
    await at.takeSeats("wheel", 0, 1);
    expect(await stale.confirm()).toBe(0);
    await cancelEvent(tenant, id, "");
    const declined = await remove();
    expect(declined.card).toContain("Permanently delete");
    expect(declined.card).toContain("cancelled bookings");
    expect(await declined.decline()).toBe(0);
    const approved = await remove();
    expect(await getEventForStaff(tenant, id)).toBeDefined();
    expect(await approved.confirm()).toBe(1);
    expect(await getEventForStaff(tenant, id)).toBeUndefined();
    await cancelEvent(tenant, eventId, "");
    expect((await change({ action: "deleteEvent" })).card).toBeUndefined();
    expect(await getEventForStaff(tenant, eventId)).toBeDefined();
  });
  test("profile edits, assignment and draft copies preserve unrelated fields and warn on overlaps", async () => {
    const { at, tenant, change, coffee } = await setup();
    const hostId = at.hostId("quang");
    const profile = await ask(
      { change: { action: "editHost", hostId, bio: "Roasts coffee." } },
      tenant,
      at,
      "manageStore",
    );
    expect(profile.card).toContain("Roasts coffee.");
    expect(await profile.confirm()).toBe(1);
    const edit = await change({
      action: "editEvent",
      hostIds: [hostId],
      location: "Upstairs",
    });
    expect((await coffee())?.hosts).toHaveLength(0);
    expect(await edit.confirm()).toBe(1);
    const updated = await coffee();
    expect(updated?.hosts[0].host).toMatchObject({
      name: "Quang Lê",
      title: "coffee roaster",
      bio: "Roasts coffee.",
    });
    expect(updated).toMatchObject({
      slug: "coffee",
      priceMinor: 450000,
      location: "Upstairs",
    });
    const start = at.inDays(7).date;
    const busy = await ask(
      { hostId, from: `${start}T15:00`, until: `${start}T16:00` },
      tenant,
      at,
      "checkSchedule",
    );
    expect(busy.said).toContain("Phin coffee workshop");
    const free = await ask(
      { hostId, from: `${start}T16:00`, until: `${start}T17:00` },
      tenant,
      at,
      "checkSchedule",
    );
    expect(free.said).not.toContain("Phin coffee workshop");
    const copy = await change({
      action: "duplicate",
      sessions: [{ startsAt: `${start}T15:00`, minutes: 60, seats: 6 }],
    });
    expect(copy.card).toContain("Host schedule overlaps");
    expect(await copy.confirm()).toBe(1);
    expect(await at.created()).toMatchObject([
      {
        status: "draft",
        location: "Upstairs",
        priceMinor: 450000,
        hosts: ["Quang Lê"],
        sessions: [{ minutes: 60, seats: 6 }],
      },
    ]);
  });
  test("moving a session keeps its reservations and other dates intact", async () => {
    const { at, change, coffee } = await setup();
    const sessionId = at.sessionId("coffee", 1);
    const move = await change({
      action: "reschedule",
      sessionId,
      startsAt: `${at.inDays(15).date}T15:00`,
    });
    expect(move.card).toContain("2 booked seats");
    expect(await move.confirm()).toBe(1);
    const sessions = (await coffee())?.sessions;
    expect(sessions?.[1]).toMatchObject({
      id: sessionId,
      capacity: 8,
      seatsTaken: 2,
    });
    expect(sessions?.[0].id).toBe(at.sessionId("coffee", 0));
    expect(
      (await change({ action: "reschedule", sessionId, seats: 1 })).card,
    ).toBeUndefined();
    expect(
      (
        await change({
          action: "cancelSession",
          sessionId: at.sessionId("pho", 0),
        })
      ).card,
    ).toBeUndefined();
    expect(
      (
        await change({
          action: "editEvent",
          eventId: world.eventId("coffee"),
          title: "Different store",
        })
      ).card,
    ).toBeUndefined();
  });
  test("cancellation rechecks counts, queues paid refunds and excludes customer data", async () => {
    const { at, tenant, change, coffee } = await setup();
    const cancel = () =>
      change({
        action: "cancelSession",
        sessionId: at.sessionId("coffee", 1),
        reason: "Room closed",
      });
    const stale = await cancel();
    expect(stale.card).toContain("1 open booking");
    await at.takeSeats("coffee", 1, 1);
    expect(await stale.confirm()).toBe(0);
    const original = (await coffee())?.sessions[1];
    if (!original) throw new Error("Missing coffee session");
    await expect(
      cancelSession(
        tenant,
        original.id,
        { reason: "Room closed", later: false },
        { session: original, bookings: 1 },
      ),
    ).rejects.toThrow("Nothing was cancelled");
    const fresh = await cancel();
    expect(fresh.card).toContain("2 open bookings");
    expect((await coffee())?.sessions[1].status).toBe("scheduled");
    expect(await fresh.confirm()).toBe(1);
    expect((await coffee())?.sessions.map((s) => s.status)).toEqual([
      "scheduled",
      "cancelled",
      "scheduled",
    ]);
    const refunds = await ask({ view: "refunds" }, tenant, at, "reviewQueue");
    expect(refunds.said).not.toContain(at.given[0]);
    expect(refunds.said).toContain("refund_requested");
    expect(refunds.said).not.toContain(at.customer.customerName);
    expect(refunds.said).not.toContain("@");
    const pending = await ask({ view: "review" }, tenant, at, "reviewQueue");
    expect(pending.said).not.toContain(at.neighbour);
    expect(pending.said).toContain("Phin coffee workshop");
    expect(pending.card).toBeUndefined();
    expect(await at.bookings()).toMatchObject([
      { payment: "refund_requested" },
    ]);
  });
});
