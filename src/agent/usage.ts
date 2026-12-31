import {
  type ProviderMetadata,
  simulateStreamingMiddleware,
  wrapLanguageModel,
} from "ai";
import type { AgentName } from "@/db/schema";
import { requestBudget } from "@/lib/assistant-limits";
import { billed } from "./cost";
import type { AgentTrace } from "./trace";

const exhausted =
  "This request reached its spending limit. Check the results above before asking again.";

/**
 * The SDK runs approved tools before preparing the next inference. A local
 * final step preserves those results in the stream and saved chat even when
 * there is no allowance for another provider call.
 */
export function checkBudget(
  agent: AgentName,
  trace?: AgentTrace,
  denied?: string,
) {
  return ({ steps }: { steps: { providerMetadata?: ProviderMetadata }[] }) => {
    const spent = steps.reduce(
      (sum, step) => sum + (billed(step.providerMetadata) ?? 0),
      0,
    );
    if (!denied && spent < requestBudget[agent]) return;
    const notice = denied
      ? `${denied} Check the result of your confirmation above.`
      : exhausted;
    trace?.limited(notice);
    return { model: localReply(notice) };
  };
}

function localReply(text: string) {
  return wrapLanguageModel({
    middleware: simulateStreamingMiddleware(),
    model: {
      specificationVersion: "v4",
      provider: "doorlist",
      modelId: "usage-limit",
      supportedUrls: {},
      async doGenerate() {
        return {
          content: [{ type: "text", text }],
          finishReason: { unified: "stop", raw: undefined },
          usage: {
            inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 0, text: 0, reasoning: 0 },
          },
          warnings: [],
        };
      },
      async doStream() {
        throw new Error("Local replies use simulated streaming.");
      },
    },
  });
}
