/** The chat window, talking to the real route code and a scripted model. */
import { Chat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  isToolUIPart,
  simulateStreamingMiddleware,
  type ToolLoopAgent,
  type UIMessage,
  wrapLanguageModel,
} from "ai";
import { Client } from "pg";
import { restore } from "@/agent/chat";
import { createEventAgent } from "@/agent/event-agent";
import { respond } from "@/agent/respond";
import { createSupportAgent } from "@/agent/support-agent";
import { findMembership } from "@/data/accounts";
import type { ChatOwner } from "@/data/chats";
import type { AgentName } from "@/db/schema";
import { toRequest } from "@/lib/chat";
import { scriptedModel } from "../evals/scripted";
import type { Step } from "../evals/types";
import type { World } from "../evals/world";

export async function ownerOf(
  { store, customer, staff }: World,
  agent: AgentName,
): Promise<ChatOwner> {
  if (agent === "support") return { ...customer, agent };
  const { tenant } = staff;
  const membership = await findMembership(store.slug, tenant.userId);
  if (!membership) throw new Error("They aren't staff.");
  return { tenant, accountId: membership.accountId, agent };
}

type Options = {
  /** What the model says or does each time it's called. */
  steps: Step[];
  /** Goes on where another window was, or where the server says it was. */
  from?: UIMessage[];
  id?: string;
  /** Changes what the server answers, or doesn't let it through. */
  network?: (response: Response) => Response | Promise<Response>;
};

export async function openWindow(
  world: World,
  agent: AgentName,
  { steps, from = [], id = crypto.randomUUID(), network }: Options,
) {
  const owner = await ownerOf(world, agent);
  const script = scriptedModel(steps);
  const model = wrapLanguageModel({
    model: script,
    middleware: simulateStreamingMiddleware(),
  });
  const { store, customer, staff } = world;
  /** What the server still has to do once the response has ended. */
  const rest: Promise<void>[] = [];
  const sentBodies: string[] = [];
  let status = 0;

  const chat = new Chat<UIMessage>({
    id,
    messages: from,
    transport: new DefaultChatTransport({
      api: "http://localhost/chat",
      prepareSendMessagesRequest: toRequest,
      fetch: (async (url: string, init: RequestInit) => {
        sentBodies.push(String(init.body));
        const tasks: (() => Promise<void>)[] = [];
        const response = await respond(
          new Request(url, init),
          (task) => tasks.push(task),
          async ({ id: chatId }) => ({
            owner,
            createAgent: ({ sent, refused, denied }) => {
              const context = {
                store,
                chatId,
                sent,
                denied,
                onRefused: refused,
              };
              return (agent === "support"
                ? createSupportAgent({ ...customer, ...context }, model)
                : createEventAgent(
                    { ...staff, ...context },
                    model,
                  )) as unknown as ToolLoopAgent;
            },
          }),
        );
        status = response.status;
        rest.push(...tasks.map((task) => task()));
        return (await network?.(response)) ?? response;
      }) as unknown as typeof fetch,
    }),
  });

  return {
    id,
    say: (text: string) => chat.sendMessage({ text }),
    retry: () => chat.regenerate(),
    /** Answers the card in the last message. */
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
    messages: () => chat.messages,
    error: () => chat.error,
    /** Of the last answer. */
    status: () => status,
    sentBodies,
    settled: () => Promise.all(rest),
    prompts: () => script.doGenerateCalls.map(({ prompt }) => prompt),
  };
}

export type Window = Awaited<ReturnType<typeof openWindow>>;

/** What a window gets when it's opened again. */
export const reload = async (world: World, agent: AgentName, now?: Date) =>
  restore(await ownerOf(world, agent), world.store.timezone, now);

/** As if everything in a store's chats so far had happened earlier. */
export async function age(world: World, minutes: number) {
  const client = new Client({
    connectionString: process.env.DATABASE_URL_UNPOOLED,
  });
  await client.connect();
  await client.query(
    "update agent_messages set saved_at = saved_at - make_interval(mins => $2) where store_id = $1",
    [world.store.id, minutes],
  );
  await client.end();
}

/** What the last message says, and how its cards ended. */
export const outline = (messages: UIMessage[]) =>
  messages.map(({ role, parts }) => [
    role,
    ...parts.flatMap((part) =>
      part.type === "text"
        ? [part.text]
        : isToolUIPart(part)
          ? [`${part.type.slice(5)} ${part.state}`]
          : [],
    ),
  ]);
