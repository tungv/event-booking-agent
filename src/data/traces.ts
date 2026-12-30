import { and, asc, count, desc, eq, gte, lt, type SQL, sql } from "drizzle-orm";
import { openConversation } from "@/data/chats";
import { type Tenant, type Tx, withTenant } from "@/db/client";
import {
  type AgentName,
  type AgentRunStatus,
  agentConversations,
  agentRuns,
  agentSteps,
  stores,
} from "@/db/schema";
import type { ConversationView } from "@/lib/validation";

type StoreTenant = Tenant & { storeId: string };

// ---------------------------------------------------------------------------
// Writing, as the person the assistant is working for

export type NewStep = Omit<typeof agentSteps.$inferInsert, "storeId" | "runId">;

export async function startRun(
  tenant: StoreTenant,
  conversation: { accountId: string; agent: AgentName; chatId: string },
  run: { id: string; model: string; release: string; startedAt: Date },
  steps: NewStep[],
) {
  const { storeId } = tenant;
  await withTenant(tenant, async (tx) => {
    const { chatId, ...whose } = conversation;
    const id = await openConversation(tx, { tenant, ...whose }, chatId);
    await tx.insert(agentRuns).values({ ...run, storeId, conversationId: id });
    await insertSteps(tx, storeId, run.id, steps);
  });
}

export async function addStep(
  tenant: StoreTenant,
  runId: string,
  step: NewStep,
) {
  await withTenant(tenant, (tx) =>
    insertSteps(tx, tenant.storeId, runId, [step]),
  );
}

async function insertSteps(
  tx: Tx,
  storeId: string,
  runId: string,
  steps: NewStep[],
) {
  if (steps.length === 0) return;
  await tx
    .insert(agentSteps)
    .values(steps.map((step) => ({ ...step, storeId, runId })));
}

export async function endRun(
  tenant: StoreTenant,
  runId: string,
  end: { status: Exclude<AgentRunStatus, "running">; error: string },
) {
  await withTenant(tenant, (tx) =>
    tx
      .update(agentRuns)
      .set({ ...end, endedAt: new Date() })
      .where(
        and(eq(agentRuns.storeId, tenant.storeId), eq(agentRuns.id, runId)),
      ),
  );
}

// ---------------------------------------------------------------------------
export async function isOperator(tenant: Tenant) {
  return withTenant(tenant, async (tx) => {
    const { rows } = await tx.execute<{ allowed: boolean }>(
      sql`select app.is_operator() as allowed`,
    );
    return rows[0].allowed;
  });
}

export function operatorStores(tenant: Tenant) {
  return withTenant(tenant, (tx) =>
    tx
      .select({
        id: stores.id,
        name: stores.name,
        slug: stores.slug,
        timezone: stores.timezone,
      })
      .from(stores)
      .orderBy(asc(stores.name), asc(stores.slug)),
  );
}

// Operators can read across stores. Other callers see only their own traces.

/**
 * What only shows later. A run is "lost" when its function was killed before it
 * could say how it ended, and "unconfirmed" when nobody ever answered its card.
 */
export type RunStatus = AgentRunStatus | "lost" | "unconfirmed";

// Well past the route's maxDuration, so it can't still be going.
const isLost = sql`(${agentRuns.status} = 'running' and ${agentRuns.startedAt} < now() - interval '5 minutes')`;
// Table names are spelled out, since Drizzle's bare "id" would mean the later
// run's in there.
const isLatest = sql`not exists (
  select 1 from agent_runs later
  where later.store_id = agent_runs.store_id
    and later.conversation_id = agent_runs.conversation_id
    and later.started_at > agent_runs.started_at
)`;
// Long enough to have decided. Answering after all takes it back, since nothing
// about this is saved.
const isUnconfirmed = sql`(${agentRuns.status} = 'waiting' and ${agentRuns.endedAt} < now() - interval '30 minutes' and ${isLatest})`;
const runStatus = sql<RunStatus>`case when ${isLost} then 'lost' when ${isUnconfirmed} then 'unconfirmed' else ${agentRuns.status}::text end`;
// Closing the page right after pressing Confirm is fine, once it's done.
const gotIt = sql`exists (
  select 1 from agent_steps yes
  join agent_steps done on done.run_id = yes.run_id and done.tool_call_id = yes.tool_call_id
  where yes.run_id = agent_runs.id and yes.kind = 'customer' and yes.tool_call_id <> ''
    and done.kind = 'tool' and done.status = 'ok'
)`;
/** They went away in the middle, and didn't come back to it. */
const isAbandoned = sql`(${isUnconfirmed} or (${agentRuns.status} = 'left' and ${isLatest} and not ${gotIt}))`;
const badRun = sql`(${agentRuns.status} in ('failed', 'step_limit', 'token_limit') or ${isLost})`;
const badStep = sql`${agentSteps.status} = 'failed'`;

const since = (days: number, end?: Date) =>
  end
    ? and(
        gte(agentRuns.startedAt, new Date(end.getTime() - days * 86400000)),
        lt(agentRuns.startedAt, end),
      )
    : gte(agentRuns.startedAt, sql`now() - make_interval(days => ${days})`);
const milliseconds = sql`extract(epoch from ${agentRuns.endedAt} - ${agentRuns.startedAt}) * 1000`;
const percentile = (at: number, of: SQL | typeof agentSteps.durationMs) =>
  sql<
    number | null
  >`(percentile_cont(${sql.raw(String(at))}) within group (order by ${of}))::int`;

type ConversationFilter = {
  agent?: AgentName;
  days?: number;
  search?: string;
  end?: Date;
  toolName?: string;
  failure?: string;
};
function conversationFilters(
  tenant: Tenant,
  { agent, days = 30, search = "", end, toolName, failure }: ConversationFilter,
) {
  const said = sql`${agentSteps.output} ->> 'text'`;
  const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  return {
    said,
    where: and(
      tenant.storeId === null
        ? undefined
        : eq(agentRuns.storeId, tenant.storeId),
      since(days, end),
      agent && eq(agentConversations.agent, agent),
    ),
    having: and(
      toolName
        ? sql`bool_or(${agentSteps.tool} = ${toolName} and ${agentSteps.kind} in ('tool','card'))`
        : undefined,

      failure
        ? sql`bool_or((${badStep} and coalesce(nullif(${agentSteps.tool}, ''), ${agentSteps.kind}::text) = ${failure}) or (${badRun} and ${runStatus} = ${failure}))`
        : undefined,
      search
        ? sql`bool_or(${said} ilike ${pattern} or ${agentSteps.error} ilike ${pattern} or ${agentRuns.error} ilike ${pattern} or ${agentSteps.tool} ilike ${pattern})`
        : undefined,
    ),
  };
}
export async function conversationCounts(
  tenant: Tenant,
  filter: ConversationFilter = {},
) {
  const { where, having } = conversationFilters(tenant, filter);
  return withTenant(tenant, async (tx) => {
    const sessions = tx
      .select({
        problem: sql<boolean>`bool_or(${badRun} or ${badStep})`.as("problem"),
        abandoned: sql<boolean>`bool_or(${isAbandoned})`.as("abandoned"),
      })
      .from(agentRuns)
      .innerJoin(
        agentConversations,
        eq(agentConversations.id, agentRuns.conversationId),
      )
      .leftJoin(agentSteps, eq(agentSteps.runId, agentRuns.id))
      .where(where)
      .groupBy(agentConversations.id)
      .having(having)
      .as("sessions");
    const [counts] = await tx
      .select({
        all: count(),
        problems: sql<number>`count(*) filter(where ${sessions.problem})::int`,
        abandoned: sql<number>`count(*) filter(where ${sessions.abandoned})::int`,
      })
      .from(sessions);
    return counts;
  });
}
export async function listConversations(
  tenant: Tenant,
  {
    view = "all",
    limit = 100,
    offset = 0,
    ...filter
  }: ConversationFilter & {
    view?: ConversationView;
    limit?: number;
    offset?: number;
  } = {},
) {
  const { said, where, having } = conversationFilters(tenant, filter);
  // A run that failed because of a step is one problem, not two.
  const problems = sql<number>`(count(distinct ${agentRuns.id}) filter (where ${badRun})
    + count(*) filter (where ${badStep} and not ${badRun}))::int`;
  return withTenant(tenant, (tx) =>
    tx
      .select({
        id: agentConversations.id,
        storeId: agentConversations.storeId,
        agent: agentConversations.agent,
        opening: sql<string>`coalesce((array_agg(${said} order by ${agentRuns.startedAt}, ${agentSteps.position})
          filter (where ${agentSteps.kind} = 'customer' and ${said} <> ''))[1], '')`,
        lastAt: sql`max(${agentRuns.startedAt})`.mapWith(agentRuns.startedAt),
        status: sql<RunStatus>`(array_agg(${runStatus} order by ${agentRuns.startedAt} desc))[1]`,
        runs: sql<number>`count(distinct ${agentRuns.id})::int`,
        problems,
        reason: sql<
          string | null
        >`(array_agg(coalesce(nullif(${agentSteps.error},''),nullif(${agentRuns.error},''),nullif(${agentSteps.tool},'' ) || ' failed',${runStatus}) order by ${agentRuns.startedAt} desc, ${badStep} desc, ${agentSteps.position}) filter(where ${badStep} or ${badRun}))[1]`,
        tokens: sql<number>`coalesce(sum(${agentSteps.inputTokens} + ${agentSteps.outputTokens}), 0)::int`,
      })
      .from(agentRuns)
      .innerJoin(
        agentConversations,
        eq(agentConversations.id, agentRuns.conversationId),
      )
      .leftJoin(agentSteps, eq(agentSteps.runId, agentRuns.id))
      .where(where)
      .groupBy(agentConversations.id)
      .having(
        and(
          having,
          view === "problems" ? sql`${problems}>0` : undefined,
          view === "abandoned" ? sql`bool_or(${isAbandoned})` : undefined,
        ),
      )
      .orderBy(
        desc(sql`max(${agentRuns.startedAt})`),
        desc(agentConversations.id),
      )
      .limit(limit)
      .offset(offset),
  );
}

export type ConversationSummary = Awaited<
  ReturnType<typeof listConversations>
>[number];

export async function getConversation(tenant: Tenant, id: string) {
  return withTenant(tenant, async (tx) => {
    const [conversation] = await tx
      .select({
        id: agentConversations.id,
        storeId: agentConversations.storeId,
        agent: agentConversations.agent,
        createdAt: agentConversations.createdAt,
      })
      .from(agentConversations)
      .where(
        and(
          tenant.storeId === null
            ? undefined
            : eq(agentConversations.storeId, tenant.storeId),
          eq(agentConversations.id, id),
        ),
      );
    if (!conversation) return null;
    const runs = await tx
      .select({
        id: agentRuns.id,
        status: runStatus,
        model: agentRuns.model,
        release: agentRuns.release,
        error: agentRuns.error,
        startedAt: agentRuns.startedAt,
        endedAt: agentRuns.endedAt,
      })
      .from(agentRuns)
      .where(eq(agentRuns.conversationId, id))
      .orderBy(asc(agentRuns.startedAt));
    const steps = await tx
      .select({
        id: agentSteps.id,
        bookingStatuses: sql<
          string[] | null
        >`case when ${agentSteps.kind} = 'tool' and ${agentSteps.tool} = 'bookSeats'
          then app.booking_outcome(${agentSteps.id}) end`,
        runId: agentSteps.runId,
        kind: agentSteps.kind,
        status: agentSteps.status,
        tool: agentSteps.tool,
        toolCallId: agentSteps.toolCallId,
        input: agentSteps.input,
        output: agentSteps.output,
        error: agentSteps.error,
        startedAt: agentSteps.startedAt,
        durationMs: agentSteps.durationMs,
        inputTokens: agentSteps.inputTokens,
        cachedInputTokens: agentSteps.cachedInputTokens,
        outputTokens: agentSteps.outputTokens,
        costUsd: agentSteps.costUsd,
      })
      .from(agentSteps)
      .innerJoin(agentRuns, eq(agentRuns.id, agentSteps.runId))
      .where(eq(agentRuns.conversationId, id))
      .orderBy(asc(agentSteps.position));
    return {
      ...conversation,
      runs: runs.map((run) => ({
        ...run,
        steps: steps.filter((step) => step.runId === run.id),
      })),
    };
  });
}

export type Conversation = NonNullable<
  Awaited<ReturnType<typeof getConversation>>
>;
export type Run = Conversation["runs"][number];
export type Step = Run["steps"][number];

/** What to compare before and after changing an assistant. Both without `agent`. */
export async function getTraceStats(
  tenant: Tenant,
  days: number,
  agent?: AgentName,
  end?: Date,
) {
  const recent = and(
    tenant.storeId === null ? undefined : eq(agentRuns.storeId, tenant.storeId),
    since(days, end),
    // Spelled out, like in isLatest.
    agent &&
      sql`exists (
        select 1 from agent_conversations c
        where c.id = agent_runs.conversation_id and c.agent = ${agent}
      )`,
  );
  return withTenant(tenant, async (tx) => {
    const [totals] = await tx
      .select({
        conversations: sql<number>`count(distinct ${agentRuns.conversationId})::int`,
        // Also counts a step that failed in a run that ended well. The run's id is
        // spelled out, since Drizzle's bare "id" would mean the step's in there.
        withProblems: sql<number>`count(distinct ${agentRuns.conversationId}) filter (
          where ${badRun} or exists (
            select 1 from agent_steps s where s.run_id = agent_runs.id and s.status = 'failed'
          ))::int`,
        abandoned: sql<number>`count(*) filter (where ${isAbandoned})::int`,
        runs: count(),
        medianMs: percentile(0.5, milliseconds),
        slowMs: percentile(0.95, milliseconds),
      })
      .from(agentRuns)
      .where(recent);
    // What a model call cost is unknown before it was recorded, and for models
    // outside AI Gateway. Such a conversation would look cheap, so it's left out.
    const spent = tx
      .select({
        cost: sql<number>`sum(${agentSteps.costUsd})`.as("cost"),
        resolved:
          sql<boolean>`(array_agg(${runStatus} order by ${agentRuns.startedAt} desc))[1] = 'answered'`.as(
            "resolved",
          ),
      })
      .from(agentRuns)
      .innerJoin(agentSteps, eq(agentSteps.runId, agentRuns.id))
      .where(and(recent, eq(agentSteps.kind, "model")))
      .groupBy(agentRuns.conversationId)
      .having(
        sql`bool_and(${agentSteps.costUsd} is not null) filter (where ${agentSteps.status} = 'ok')`,
      )
      .as("spent");
    const [cost] = await tx
      .select({
        conversations: count(),
        resolved: sql<number>`count(*) filter (where ${spent.resolved})::int`,
        usd: sql<number>`coalesce(sum(${spent.cost}), 0)::float8`,
      })
      .from(spent);
    const endings = await tx
      .select({ status: runStatus, runs: count() })
      .from(agentRuns)
      .where(recent)
      .groupBy(sql`1`)
      .orderBy(desc(count()));
    const tools = await tx
      .select({
        tool: agentSteps.tool,
        kind: agentSteps.kind,
        calls: count(),
        refused: sql<number>`count(*) filter (where ${agentSteps.status} = 'refused')::int`,
        failed: sql<number>`count(*) filter (where ${badStep})::int`,
        medianMs: percentile(0.5, agentSteps.durationMs),
        slowMs: percentile(0.95, agentSteps.durationMs),
      })
      .from(agentSteps)
      .innerJoin(agentRuns, eq(agentRuns.id, agentSteps.runId))
      .where(and(recent, sql`${agentSteps.kind} in ('tool', 'card')`))
      .groupBy(agentSteps.tool, agentSteps.kind)
      .orderBy(desc(count()));
    const versions = await tx
      .select({
        agent: agentConversations.agent,
        release: agentRuns.release,
        model: agentRuns.model,
        firstAt: sql`min(${agentRuns.startedAt})`.mapWith(agentRuns.startedAt),
        runs: sql<number>`count(distinct ${agentRuns.id})::int`,
        badRuns: sql<number>`(count(distinct ${agentRuns.id}) filter (where ${badRun} or ${badStep}))::int`,
        inputTokens: sql<number>`coalesce(sum(${agentSteps.inputTokens}), 0)::int`,
        cachedInputTokens: sql<
          number | null
        >`sum(${agentSteps.cachedInputTokens})::int`,
        outputTokens: sql<number>`coalesce(sum(${agentSteps.outputTokens}), 0)::int`,
        costUsd: sql<number | null>`sum(${agentSteps.costUsd})::float8`,
      })
      .from(agentRuns)
      .innerJoin(
        agentConversations,
        eq(agentConversations.id, agentRuns.conversationId),
      )
      .leftJoin(agentSteps, eq(agentSteps.runId, agentRuns.id))
      .where(recent)
      .groupBy(agentConversations.agent, agentRuns.release, agentRuns.model)
      .orderBy(desc(sql`min(${agentRuns.startedAt})`));
    const firstLine = sql<string>`split_part(${agentSteps.error}, E'\n', 1)`;
    const errors = await tx
      .select({
        tool: agentSteps.tool,
        kind: agentSteps.kind,
        status: agentSteps.status,
        error: firstLine,
        times: count(),
        // The latest one, as somewhere to start reading.
        conversationId: sql<string>`(array_agg(${agentRuns.conversationId} order by ${agentSteps.startedAt} desc))[1]`,
      })
      .from(agentSteps)
      .innerJoin(agentRuns, eq(agentRuns.id, agentSteps.runId))
      .where(and(recent, sql`${agentSteps.status} in ('failed', 'refused')`))
      .groupBy(agentSteps.tool, agentSteps.kind, agentSteps.status, sql`4`)
      .orderBy(desc(count()))
      .limit(20);
    return { ...totals, cost, endings, tools, versions, errors };
  });
}

export type TraceStats = Awaited<ReturnType<typeof getTraceStats>>;
