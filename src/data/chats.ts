import "server-only";
import type { UIMessage } from "ai";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { type Tenant, type Tx, withTenant } from "@/db/client";
import {
  type AgentName,
  agentConversations,
  agentMessages,
  type ChatRole,
} from "@/db/schema";

/** Whose chat it is, and with which assistant. */
export type ChatOwner = {
  tenant: Tenant & { storeId: string };
  accountId: string;
  agent: AgentName;
};

export type SavedMessage = {
  turn: number;
  role: ChatRole;
  content: UIMessage;
  savedAt: Date;
};

const columns = {
  turn: agentMessages.turn,
  role: agentMessages.role,
  content: agentMessages.content,
  savedAt: agentMessages.savedAt,
};

/** The conversation that a chat is in, for its messages and its trace. */
export async function openConversation(
  tx: Tx,
  { tenant: { storeId }, accountId, agent }: ChatOwner,
  chatId: string,
): Promise<string> {
  await tx
    .insert(agentConversations)
    .values({ storeId, accountId, agent, chatId })
    .onConflictDoNothing();
  const [{ id }] = await tx
    .select({ id: agentConversations.id })
    .from(agentConversations)
    .where(
      and(
        eq(agentConversations.storeId, storeId),
        eq(agentConversations.accountId, accountId),
        eq(agentConversations.agent, agent),
        eq(agentConversations.chatId, chatId),
      ),
    );
  return id;
}

/**
 * Until the transaction ends, nobody else changes this chat. Without it, someone
 * who confirms a card in two windows at once would book twice.
 */
const lock = (tx: Tx, conversationId: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${conversationId}, 0))`,
  );

const readMessages = (tx: Tx, storeId: string, conversationId: string) =>
  tx
    .select(columns)
    .from(agentMessages)
    .where(
      and(
        eq(agentMessages.storeId, storeId),
        eq(agentMessages.conversationId, conversationId),
      ),
    )
    .orderBy(asc(agentMessages.turn), asc(agentMessages.role));

export type OpenChat = {
  /** Everything in it so far, in order. */
  saved: SavedMessage[];
  /** Adds a message, or replaces the one in its place. */
  save: (message: SavedMessage) => Promise<void>;
  /** Forgets the answer to what they said in this turn. */
  dropAnswer: (turn: number) => Promise<void>;
};

/** Reads and changes one chat, with nobody else in between. */
export async function inChat<T>(
  owner: ChatOwner,
  chatId: string,
  run: (chat: OpenChat) => Promise<T>,
): Promise<T> {
  const { storeId } = owner.tenant;
  return withTenant(owner.tenant, async (tx) => {
    const conversationId = await openConversation(tx, owner, chatId);
    await lock(tx, conversationId);
    return run({
      saved: await readMessages(tx, storeId, conversationId),
      async save({ content, savedAt, ...place }) {
        await tx
          .insert(agentMessages)
          .values({ storeId, conversationId, ...place, content, savedAt })
          .onConflictDoUpdate({
            target: [
              agentMessages.conversationId,
              agentMessages.turn,
              agentMessages.role,
            ],
            set: { content, savedAt },
          });
      },
      async dropAnswer(turn) {
        await tx
          .delete(agentMessages)
          .where(
            and(
              eq(agentMessages.storeId, storeId),
              eq(agentMessages.conversationId, conversationId),
              eq(agentMessages.turn, turn),
              eq(agentMessages.role, "assistant"),
            ),
          );
      },
    });
  });
}

const chatsOf = ({ tenant, accountId, agent }: ChatOwner) =>
  and(
    eq(agentConversations.storeId, tenant.storeId),
    eq(agentConversations.accountId, accountId),
    eq(agentConversations.agent, agent),
  );

/** The chat they were in last. Null if there's none, or they started over. */
export async function latestChat(
  owner: ChatOwner,
): Promise<{ id: string; saved: SavedMessage[] } | null> {
  return withTenant(owner.tenant, async (tx) => {
    const [latest] = await tx
      .select({
        chatId: agentConversations.chatId,
        conversationId: agentConversations.id,
      })
      .from(agentMessages)
      .innerJoin(
        agentConversations,
        eq(agentConversations.id, agentMessages.conversationId),
      )
      .where(chatsOf(owner))
      .orderBy(desc(agentMessages.savedAt))
      .limit(1);
    if (!latest) return null;
    const { chatId, conversationId } = latest;
    const { storeId } = owner.tenant;
    return {
      id: chatId,
      saved: await readMessages(tx, storeId, conversationId),
    };
  });
}

/** Forgets every chat they had with this assistant. The traces stay. */
export async function forgetChats(owner: ChatOwner): Promise<void> {
  await withTenant(owner.tenant, async (tx) => {
    const found = await tx
      .selectDistinct({ id: agentConversations.id })
      .from(agentMessages)
      .innerJoin(
        agentConversations,
        eq(agentConversations.id, agentMessages.conversationId),
      )
      .where(chatsOf(owner))
      .orderBy(asc(agentConversations.id));
    if (found.length === 0) return;
    // An answer that's still being written would come back otherwise.
    for (const { id } of found) await lock(tx, id);
    await tx.delete(agentMessages).where(
      and(
        eq(agentMessages.storeId, owner.tenant.storeId),
        inArray(
          agentMessages.conversationId,
          found.map(({ id }) => id),
        ),
      ),
    );
  });
}
