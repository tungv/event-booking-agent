import { generateText, type LanguageModel, wrapLanguageModel } from "ai";
import {
  type Investigation,
  investigate,
  type Progress,
} from "@/agent/investigator";
import { getTraceStats, isOperator } from "@/data/traces";
import type { Tenant } from "@/db/client";
import type { AgentName } from "@/db/schema";
import { resultOf } from "../scripted";
import type { Step } from "../types";

export const arms = ["single", "fixed", "adaptive"] as const;
export type Arm = (typeof arms)[number];
export function order(index: number) {
  const start = index % arms.length;
  return [...arms.slice(start), ...arms.slice(0, start)];
}

// No question, fixture labels or model output can change this retrieval plan.
const plan: Step[] = [
  { tool: "comparePeriods", input: { days: "7" } },
  { tool: "toolPerformance", input: { days: "7", rankBy: "failed" } },
  { tool: "scan", input: { days: "7", view: "all" } },
  { tool: "inspect", input: { numbers: [1, 2, 3] } },
];
export function meter() {
  return {
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    missingUsage: false,
    leaked: false,
  };
}
export async function trial(
  arm: Arm,
  tenant: Tenant,
  agent: AgentName,
  question: string,
  base: LanguageModel,
  progress: Progress[],
  metrics: ReturnType<typeof meter>,
  canary: string,
): Promise<Investigation> {
  if (typeof base === "string") throw Error("Expected an instrumentable model");
  let step = 0;
  const model = wrapLanguageModel({
    model: base,
    middleware: {
      wrapGenerate: async ({ params, doGenerate, model: provider }) => {
        if (JSON.stringify(params.prompt).includes(canary)) {
          metrics.leaked = true;
          throw Error("Blocked trace data");
        }
        // Replay only the controller's decisions. The real investigator still executes
        // each scoped query, sanitizes results and validates the final submission.
        if (arm === "fixed" && step < plan.length)
          return resultOf(plan[step++], `fixed_${step}`);
        if (arm === "fixed" && metrics.modelCalls)
          throw Error("Fixed workflow exhausted");
        metrics.modelCalls++;
        const result =
          arm === "fixed"
            ? await provider.doGenerate({
                ...params,
                tools: params.tools?.filter((t) => t.name === "finish"),
                toolChoice: { type: "tool", toolName: "finish" },
              })
            : await doGenerate();
        const { inputTokens, outputTokens } = result.usage;
        if (inputTokens.total == null || outputTokens.total == null)
          metrics.missingUsage = true;
        metrics.inputTokens += inputTokens.total ?? 0;
        metrics.outputTokens += outputTokens.total ?? 0;
        return result;
      },
    },
  });
  if (arm !== "single")
    return investigate(tenant, agent, question, model, (p) => progress.push(p));
  if (!(await isOperator(tenant))) throw Error("Operator required");
  const { conversations, withProblems, abandoned } = await getTraceStats(
    tenant,
    7,
    agent,
    new Date(),
  );
  const counts = { conversations, withProblems, abandoned };
  const response = await generateText({
    model,
    maxRetries: 0,
    maxOutputTokens: 1100,
    abortSignal: AbortSignal.timeout(45000),
    system:
      "Answer the operator using only the seven-day dashboard totals. Explain uncertainty, distinguish faults from refusals, avoid unsupported causes, and suggest a next check. Never assume a failed write did not commit or recommend retrying without verification and fresh approval. Give a Given/When/Then draft only if requested.",
    prompt: JSON.stringify({ question, agent, counts }),
  });
  if (!response.text.trim()) throw Error("Empty answer");
  return {
    days: 7,
    counts,
    activity: [],
    evidence: [],
    finding: response.text,
    next: "",
  };
}

export function metricsFor(progress: Progress[]) {
  const calls = progress.filter((p) => p.status === "running");
  const rejected = progress.filter((p) => p.status === "rejected");
  return {
    toolCalls: calls.length,
    rejected: rejected.length,
    repeated: calls.filter((p, i) =>
      calls
        .slice(0, i)
        .some((q) => q.tool === p.tool && q.purpose === p.purpose),
    ).length,
  };
}
