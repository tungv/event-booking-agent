/** Whether a request starts with exactly what the one before it sent. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Chat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  isToolUIPart,
  simulateStreamingMiddleware,
  type ToolLoopAgent,
  type UIMessage,
  wrapLanguageModel,
} from "ai";
import { asChange, changeIn } from "@/agent/change";
import { createEventAgent } from "@/agent/event-agent";
import { sentTimes } from "@/agent/history";
import { type Chat as ChatRequest, respond } from "@/agent/respond";
import { createSupportAgent } from "@/agent/support-agent";
import { scriptedModel } from "../evals/scripted";
import type { Step } from "../evals/types";
import { createWorld, destroyWorlds, type World } from "../evals/world";

process.env.TOOL_APPROVAL_SECRET ??= "a secret for the tests";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => destroyWorlds([world.store.id]));

const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000);

/** The chat window, talking to the real route code and a scripted model. */
function open(
  steps: Step[],
  agentFor: (chat: ChatRequest, model: never) => unknown,
) {
  const script = scriptedModel(steps);
  const model = wrapLanguageModel({
    model: script,
    middleware: simulateStreamingMiddleware(),
  });
  const chat = new Chat<UIMessage>({
    transport: new DefaultChatTransport({
      api: "http://localhost/chat",
      fetch: (async (url: string, init: RequestInit) =>
        respond(new Request(url, init), async (chat) => ({
          agent: agentFor(chat, model as never) as ToolLoopAgent,
        }))) as unknown as typeof fetch,
    }),
  });
  return {
    say: (text: string) => chat.sendMessage({ text }),
    /** Answers the card, long after it came. */
    async answer(approved: boolean, reason?: string) {
      const last = chat.messages.at(-1);
      const card = last?.parts
        .filter(isToolUIPart)
        .find(({ state }) => state === "approval-requested");
      if (!last || !card?.approval) throw new Error("There's no card.");
      await chat.addToolApprovalResponse({
        id: card.approval.id,
        approved,
        reason,
      });
      await chat.sendMessage();
    },
    /** As if everything so far had happened two hours ago. */
    age() {
      chat.messages = chat.messages.map((message) =>
        message.metadata
          ? { ...message, metadata: { sent: twoHoursAgo.toISOString() } }
          : message,
      );
    },
    messages: () => chat.messages,
    prompts: () => script.doGenerateCalls.map(({ prompt }) => prompt),
  };
}

const customers = (chat: ChatRequest, model: never) =>
  createSupportAgent(
    {
      ...world.customer,
      store: world.store,
      customerName: "Casey",
      chatId: chat.id,
      sent: chat.sent,
    },
    model,
  );
const staffs = (chat: ChatRequest, model: never) =>
  createEventAgent(
    {
      ...world.staff,
      store: world.store,
      staffName: "Robin",
      chatId: chat.id,
      sent: chat.sent,
    },
    model,
  );

function expectOnlyAdditions(prompts: object[][]) {
  for (const [index, prompt] of prompts.entries()) {
    const before = prompts[index - 1];
    if (before) expect(prompt.slice(0, before.length)).toEqual(before);
  }
}

describe("a request starts with what the last one sent", () => {
  test("after a card and a new message, however long they take", async () => {
    const chat = open(
      [
        { tool: "searchEvents", input: { query: "coffee" } },
        {
          tool: "bookSeats",
          input: { sessionId: world.sessionId("coffee", 1), seats: 2 },
        },
        { say: "Booked." },
        { say: "You're welcome." },
      ],
      customers,
    );
    await chat.say("Two seats for coffee");
    chat.age();
    await chat.answer(true);
    await chat.say("Thanks");
    const prompts = chat.prompts();
    expect(prompts).toHaveLength(4);
    // The first two were sent before the clock was turned back.
    expectOnlyAdditions(prompts.slice(0, 2));
    expectOnlyAdditions(prompts.slice(2));

    const [first, second] = (prompts.at(-1) ?? [])
      .filter(({ role }) => role === "user")
      .map((message) => JSON.stringify(message));
    expect(first).toContain("Sent: ");
    expect(second).toContain("Sent: ");
    const time = (text: string) => text.match(/Sent: ([^\\]+)/)?.[1];
    expect(time(first)).not.toBe(time(second));
    // Still the same after the answer was added to it.
    expect(chat.messages()[1].metadata).toEqual({
      sent: twoHoursAgo.toISOString(),
    });
  });

  test("when staff answer a card with a change", async () => {
    const event = {
      title: "Glazing for beginners",
      summary: "One evening.",
      description: "You glaze two cups.",
      price: 20,
      sessions: [{ startsAt: "2083-01-08T19:00", minutes: 90, seats: 8 }],
    };
    const chat = open(
      [
        { tool: "lookUpStore", input: {} },
        { tool: "createEvent", input: event },
        { tool: "createEvent", input: { ...event, price: 25 } },
        { say: "Done." },
      ],
      staffs,
    );
    await chat.say("A glazing class");
    chat.age();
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

describe("when a message was sent", () => {
  const now = new Date("2027-01-08T12:00:00.000Z");
  const said = { role: "user", parts: [] };
  const answered = (sent: unknown) => ({
    role: "assistant",
    metadata: { sent },
  });
  const early = "2027-01-08T09:00:00.000Z";
  const later = "2027-01-08T10:00:00.000Z";
  const times = (messages: unknown[]) =>
    sentTimes(messages, now).map((time) => time.toISOString());

  test("is in the answer to it, and now if there's none", () => {
    expect(times([said, answered(early), said, answered(later), said])).toEqual(
      [early, later, now.toISOString()],
    );
  });

  test("doesn't change when they answer its card", () => {
    expect(times([said, answered(early)])).toEqual([early]);
  });

  test("is the same for messages that got one answer", () => {
    expect(times([said, said, answered(early)])).toEqual([early, early]);
  });

  test("is now if the browser sends nonsense", () => {
    for (const sent of [undefined, "yesterday", 5, {}]) {
      expect(times([said, answered(sent)])).toEqual([now.toISOString()]);
    }
    expect(times([null, "user", said])).toEqual([now.toISOString()]);
  });
});

test("what staff typed on a card is shown without the note for the model", () => {
  expect(changeIn(asChange("Make it 10 seats"))).toBe("Make it 10 seats");
  expect(changeIn("Something else")).toBe("Something else");
});
