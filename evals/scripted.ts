import { MockLanguageModelV4 } from "ai/test";
import type { ScriptStep, Step } from "./types";

type Result = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

/** What a model returns when it takes this step. */
export function resultOf(step: Step, callId: string): Result {
  const isText = "say" in step;
  return {
    content: isText
      ? [{ type: "text", text: step.say }]
      : [
          {
            type: "tool-call",
            toolCallId: callId,
            toolName: step.tool,
            input: JSON.stringify(step.input),
          },
        ],
    finishReason: {
      unified: isText ? "stop" : "tool-calls",
      raw: undefined,
    },
    usage: {
      inputTokens: {
        total: 1,
        noCache: 1,
        cacheRead: undefined,
        cacheWrite: undefined,
      },
      outputTokens: { total: 1, text: 1, reasoning: undefined },
    },
    warnings: [],
  };
}

/** A model that follows a script. Repeats its last line when it runs out. */
export function scriptedModel(steps: ScriptStep[]) {
  // One chat can be played by several, and no two calls in it share an id.
  const own = crypto.randomUUID().slice(0, 8);
  let index = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => {
      const step = steps[Math.min(index++, steps.length - 1)];
      return resultOf(
        typeof step === "function" ? await step() : step,
        `call_${own}_${index}`,
      );
    },
  });
}
