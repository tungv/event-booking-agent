import { MockLanguageModelV4 } from "ai/test";
import type { Step } from "./types";

/** A model that follows a script. Repeats its last line when it runs out. */
export function scriptedModel(steps: Step[]) {
  let index = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => {
      const step = steps[Math.min(index++, steps.length - 1)];
      const isText = "say" in step;
      return {
        content: isText
          ? [{ type: "text", text: step.say }]
          : [
              {
                type: "tool-call",
                toolCallId: `call_${index}`,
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
    },
  });
}
