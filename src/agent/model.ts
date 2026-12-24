import type { LanguageModel } from "ai";

// Runs on AI Gateway's free tier, which has no Claude models. With credits on
// the account, set AGENT_MODEL to something like "anthropic/claude-haiku-5.5".
export const defaultModel = "minimax/minimax-m3.1-flash";

const model: LanguageModel = process.env.AGENT_MODEL ?? defaultModel;

/** One per agent, so that design mode can answer for each without a model. */
export const supportModel: LanguageModel = model;
export const eventModel: LanguageModel = model;
