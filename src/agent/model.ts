import type { LanguageModel } from "ai";

// Runs on AI Gateway's free tier, which has no Claude models. With credits on
// the account, set AGENT_MODEL to something like "anthropic/claude-haiku-5.5".
export const defaultModel = "minimax/minimax-m3.1-flash";

/** On its own, so that design mode can answer without a model. */
export const supportModel: LanguageModel =
  process.env.AGENT_MODEL ?? defaultModel;
