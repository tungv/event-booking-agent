import { setTimeout as pause } from "node:timers/promises";
import { gateway, type LanguageModel, wrapLanguageModel } from "ai";
import { tooBusy } from "@/agent/busy";

// Runs on AI Gateway's free tier, which has no Claude models. With credits on
// the account, set AGENT_MODEL to something like "anthropic/claude-haiku-5.5".
// The free tier limits each model per provider, and this one has many of them.
export const defaultModel = "deepseek/deepseek-v4.1-flash-1017";

type Model = Parameters<typeof wrapLanguageModel>[0]["model"];

/**
 * The same model, but it gives up soon when it's rate limited. The AI SDK would
 * wait for as long as the gateway asks, up to a minute. The person sees nothing
 * in that time, and then Vercel stops the function.
 */
export function impatient(model: Model, waits = [2_000, 4_000]) {
  async function call<T>(run: () => PromiseLike<T>, signal?: AbortSignal) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await run();
      } catch (error) {
        if (!isRateLimit(error)) throw error;
        // A plain error, or the SDK would start waiting after all.
        if (attempt === waits.length)
          throw new Error(tooBusy, { cause: error });
        await pause(waits[attempt], undefined, { signal });
      }
    }
  }
  return wrapLanguageModel({
    model,
    middleware: {
      wrapGenerate: ({ doGenerate, params }) =>
        call(doGenerate, params.abortSignal),
      wrapStream: ({ doStream, params }) => call(doStream, params.abortSignal),
    },
  });
}

const isRateLimit = (error: unknown) =>
  error instanceof Error && "statusCode" in error && error.statusCode === 429;

const model: LanguageModel = impatient(
  gateway(process.env.AGENT_MODEL ?? defaultModel),
);

/** One per agent, so that design mode can answer for each without a model. */
export const supportModel: LanguageModel = model;
export const eventModel: LanguageModel = model;
export const investigatorModel: LanguageModel = model;
