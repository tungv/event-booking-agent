/** Whether a request starts with exactly what the one before it sent. */
import { afterAll, describe, expect, test } from "bun:test";
import { asChange, changeIn } from "@/agent/change";
import type { AgentName } from "@/db/schema";
import type { Step } from "../evals/types";
import { createWorld, destroyWorlds, type World } from "../evals/world";
import { age, openWindow } from "./chat-window";

process.env.TOOL_APPROVAL_SECRET ??= "a secret for the tests";

const worlds: string[] = [];
afterAll(() => destroyWorlds(worlds));

/** A chat in a store of its own, so that turning back its clock bothers nobody. */
async function open(agent: AgentName, steps: (world: World) => Step[]) {
  const world = await createWorld();
  worlds.push(world.store.id);
  const chat = await openWindow(world, agent, { steps: steps(world) });
  return { ...chat, world, twoHoursPass: () => age(world, 120) };
}

function expectOnlyAdditions(prompts: object[][]) {
  for (const [index, prompt] of prompts.entries()) {
    const before = prompts[index - 1];
    if (before) expect(prompt.slice(0, before.length)).toEqual(before);
  }
}

describe("a request starts with what the last one sent", () => {
  test("after a card and a new message, however long they take", async () => {
    const chat = await open("support", (world) => [
      { tool: "searchEvents", input: { query: "coffee" } },
      {
        tool: "bookSeats",
        input: { sessionId: world.sessionId("coffee", 1), seats: 2 },
      },
      { say: "Booked." },
      { say: "You're welcome." },
    ]);
    await chat.say("Two seats for coffee");
    await chat.twoHoursPass();
    await chat.answer(true);
    await chat.say("Thanks");
    const prompts = chat.prompts();
    expect(prompts).toHaveLength(4);
    // The first two were sent before the clock was turned back.
    expectOnlyAdditions(prompts.slice(0, 2));
    expectOnlyAdditions(prompts.slice(2));
    expect(prompts[2].slice(2)).toEqual(
      expect.arrayContaining(prompts[1].slice(2)),
    );

    const [first, second] = (prompts.at(-1) ?? [])
      .filter(({ role }) => role === "user")
      .map((message) => JSON.stringify(message));
    const time = (text: string) => text.match(/Sent: ([^\\]+)/)?.[1];
    expect(time(first)).toBeString();
    expect(time(second)).toBeString();
    expect(time(first)).not.toBe(time(second));
  });

  test("when what they confirmed can't be done as the card said", async () => {
    const book = (world: World) => ({
      tool: "bookSeats",
      input: { sessionId: world.sessionId("coffee", 1), seats: 2 },
    });
    const chat = await open("support", (world) => [
      book(world),
      book(world),
      { say: "Booked." },
    ]);
    await chat.say("Two seats for coffee");
    const { world } = chat;
    await world.setPrice("coffee", 500_000);
    await chat.answer(true);
    await chat.answer(true);
    expect(await world.bookings()).toHaveLength(1);
    const prompts = chat.prompts();
    expect(prompts).toHaveLength(3);
    expect(JSON.stringify(prompts[1])).toContain("Something has changed since");
    expectOnlyAdditions(prompts);
  });

  test("when staff answer a card with a change", async () => {
    const event = {
      title: "Glazing for beginners",
      summary: "One evening.",
      description: "You glaze two cups.",
      price: 20,
      sessions: [{ startsAt: "2083-01-08T19:00", minutes: 90, seats: 8 }],
    };
    const chat = await open("event", () => [
      { tool: "lookUpStore", input: {} },
      { tool: "createEvent", input: event },
      { tool: "createEvent", input: { ...event, price: 25 } },
      { say: "Done." },
    ]);
    await chat.say("A glazing class");
    await chat.twoHoursPass();
    await chat.answer(false, asChange("Make it 25"));
    await chat.answer(true);
    await chat.say("Thanks");
    const prompts = chat.prompts();
    expect(prompts).toHaveLength(5);
    expectOnlyAdditions(prompts.slice(0, 2));
    expectOnlyAdditions(prompts.slice(2));
    // Everything but the time, which was turned back.
    expect(prompts[2][0]).toEqual(prompts[1][0]);
    expect(prompts[2].slice(2, 4)).toEqual(prompts[1].slice(2, 4));
    expect(JSON.stringify(prompts[2].at(-1))).toContain(
      "They answered it with a change: Make it 25",
    );
  });
});

test("staff get a calendar of the weeks around each day they write on", async () => {
  const chat = await open("event", () => [{ say: "Hello." }]);
  await chat.say("Hi");
  await chat.say("Hi again");
  await age(chat.world, 21 * 24 * 60);
  await chat.say("Good morning");
  await chat.say("Still there?");
  const prompts = chat.prompts();
  const [instructions, ...others] = prompts.at(-1) ?? [];
  // It would be out of date there, or change what every request starts with.
  expect(JSON.stringify(instructions)).not.toMatch(/\d{4}-\d{2}-\d{2},/);
  const calendars = others
    .filter(({ role }) => role === "user")
    .map(
      (message) =>
        JSON.stringify(message).match(/The next four weeks: \w+ ([\d-]+)/)?.[1],
    );
  expect(calendars).toEqual([
    expect.any(String),
    undefined,
    expect.any(String),
    undefined,
  ]);
  const [first, , third] = calendars.map((date) => Date.parse(date ?? ""));
  expect((third - first) / 86_400_000).toBe(21);
  expectOnlyAdditions(prompts.slice(2));
});

test("what staff typed on a card is shown without the note for the model", () => {
  expect(changeIn(asChange("Make it 10 seats"))).toBe("Make it 10 seats");
  expect(changeIn("Something else")).toBe("Something else");
});
