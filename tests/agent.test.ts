/** What the assistant's tools and prompt give the model, without a model. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { billed } from "@/agent/cost";
import { createSupportAgent } from "@/agent/support-agent";
import { scriptedModel } from "../evals/scripted";
import { createWorld, destroyWorlds, type World } from "../evals/world";

let world: World;
beforeAll(async () => {
  world = await createWorld();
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
