/** What the assistant's tools and prompt give the model, without a model. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ModelMessage } from "ai";
import { billed } from "@/agent/cost";
import { createSupportAgent } from "@/agent/support-agent";
import { scriptedModel } from "../evals/scripted";
import { createWorld, destroyWorlds, type World } from "../evals/world";

process.env.TOOL_APPROVAL_SECRET ??= "only-for-tests-".repeat(3);

let world: World;
beforeAll(async () => {
  world = await createWorld([
    { event: "coffee", session: 0, seats: 2 },
    { event: "coffee", session: 2, seats: 2, paid: true, cancelled: true },
  ]);
});
afterAll(() => destroyWorlds([world.store.id]));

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
