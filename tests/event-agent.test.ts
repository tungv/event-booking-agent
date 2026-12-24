/** What the event assistant may do, whatever the model asks for. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ModelMessage } from "ai";
import { eq } from "drizzle-orm";
import { createEventAgent } from "@/agent/event-agent";
import { addMedia, createEvent, listEventsForStaff } from "@/data/events";
import { withTenant } from "@/db/client";
import { events } from "@/db/schema";
import { scriptedModel } from "../evals/scripted";
import { createWorld, destroyWorlds, type World } from "../evals/world";

process.env.TOOL_APPROVAL_SECRET ??= "only-for-tests-".repeat(3);

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => destroyWorlds([world.store.id]));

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

/** Has the model call createEvent, and returns the card or the refusal. */
async function ask(input: object, tenant = world.staff.tenant) {
  let saved = 0;
  const agent = () =>
    createEventAgent(
      { store: world.store, tenant, staffName: "", onCreated: () => saved++ },
      scriptedModel([{ tool: "createEvent", input }, { say: "OK." }]),
    );
  const messages: ModelMessage[] = [{ role: "user", content: "Go" }];
  const result = await agent().generate({ messages });
  messages.push(...result.responseMessages);
  const requests = result.content.filter(
    (part) => part.type === "tool-approval-request",
  );
  const [card] = requests.filter((part) => !part.isAutomatic);
  const confirm = async () => {
    messages.push({
      role: "tool",
      content: [
        {
          type: "tool-approval-response",
          approvalId: card.approvalId,
          approved: true,
        },
      ],
    });
    await agent().generate({ messages });
    return saved;
  };
  return {
    card: card?.reason,
    said: JSON.stringify(result.responseMessages),
    confirm,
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

describe("after a card is declined", () => {
  /** Answers the first card, and returns how many come after it. */
  async function decline(reason?: string, then?: string) {
    const create = { tool: "createEvent", input: valid() };
    const model = scriptedModel([create, create, { say: "OK." }]);
    const agent = createEventAgent(
      { store: world.store, tenant: world.staff.tenant, staffName: "" },
      model,
    );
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
        { store: world.store, tenant: world.staff.tenant, staffName: "" },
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

describe("deleting", () => {
  const newEvent = (status: "draft" | "published" = "draft") => {
    const slug = `class-${crypto.randomUUID().slice(0, 8)}`;
    return createEvent(
      world.staff.tenant,
      {
        slug,
        title: slug,
        summary: "",
        description: "",
        location: "",
        priceMinor: 0,
        status,
      },
      [],
    );
  };
  const exists = async (id: string) =>
    (await listEventsForStaff(world.staff.tenant)).some((e) => e.id === id);

  /** Has the model call deleteEvent for each id, and answers every card. */
  async function remove(
    ids: string[],
    {
      approved = true,
      tenant = world.staff.tenant,
      beforeAnswer = async () => {},
    } = {},
  ) {
    const cards: string[] = [];
    const deletedMedia: string[] = [];
    const agent = createEventAgent(
      {
        store: world.store,
        tenant,
        staffName: "",
        onDeleted: (urls) => deletedMedia.push(...urls),
      },
      scriptedModel([
        ...ids.map((eventId) => ({ tool: "deleteEvent", input: { eventId } })),
        { say: "OK." },
      ]),
    );
    const messages: ModelMessage[] = [{ role: "user", content: "Go" }];
    while (true) {
      const result = await agent.generate({ messages });
      messages.push(...result.responseMessages);
      const [card] = result.content
        .filter((part) => part.type === "tool-approval-request")
        .filter((part) => !part.isAutomatic);
      if (!card) break;
      cards.push(card.reason ?? "");
      await beforeAnswer();
      const { approvalId } = card;
      messages.push({
        role: "tool",
        content: [{ type: "tool-approval-response", approvalId, approved }],
      });
    }
    return { cards, deletedMedia, said: JSON.stringify(messages) };
  }

  test("a draft goes once it's confirmed, with its images", async () => {
    const id = await newEvent();
    const url = "https://example.com/a.jpg";
    await addMedia(world.staff.tenant, id, [{ url, alt: "" }]);
    const { cards, deletedMedia } = await remove([id], {
      beforeAnswer: async () => expect(await exists(id)).toBe(true),
    });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toStartWith("Delete the draft “class-");
    expect(cards[0]).toContain("1 image");
    expect(await exists(id)).toBe(false);
    expect(deletedMedia).toEqual([url]);
  });

  test("a declined draft stays, and isn't asked about again", async () => {
    const [id, other] = await Promise.all([newEvent(), newEvent()]);
    const { cards } = await remove([id, id, other], { approved: false });
    // The other one is a different question.
    expect(cards).toHaveLength(2);
    expect(await exists(id)).toBe(true);
    expect(await exists(other)).toBe(true);
  });

  test("an event that was published is refused", async () => {
    const id = await newEvent("published");
    const { cards, said } = await remove([id]);
    expect(cards).toEqual([]);
    expect(said).toContain("only drafts can be deleted here");
    expect(await exists(id)).toBe(true);
  });

  test("also when that happens while the card is up", async () => {
    const id = await newEvent();
    const { cards, said, deletedMedia } = await remove([id], {
      beforeAnswer: () =>
        withTenant(world.staff.tenant, async (tx) => {
          await tx
            .update(events)
            .set({ status: "published" })
            .where(eq(events.id, id));
        }),
    });
    expect(cards).toHaveLength(1);
    expect(said).toContain("only drafts can be deleted here");
    expect(await exists(id)).toBe(true);
    expect(deletedMedia).toEqual([]);
  });

  test("a customer can't, and a made-up id is refused", async () => {
    const id = await newEvent();
    const { cards } = await remove([id], { tenant: world.customer.tenant });
    expect(cards).toEqual([]);
    expect(await exists(id)).toBe(true);
    const { said } = await remove(["the kite one"]);
    expect(said).not.toContain("failed on our side");
  });
});
