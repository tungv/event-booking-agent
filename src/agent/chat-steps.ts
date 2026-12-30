import { isStepCount, type ModelMessage } from "ai";

const limit = 8;

/** Reserve the last model call for a reply, even after seven rounds of tools. */
export const chatSteps = {
  stopWhen: isStepCount(limit),
  prepareStep({
    stepNumber,
    messages,
  }: {
    stepNumber: number;
    messages: ModelMessage[];
  }) {
    if (stepNumber < limit - 1) return;
    return {
      activeTools: [],
      toolChoice: "none" as const,
      // Keep the original instructions and cached prefix intact. This reminder
      // follows the tool results for this call only and never enters chat history.
      messages: [
        ...messages,
        {
          role: "user" as const,
          content:
            "<context>Tool use is finished for this reply. Give a short plain-text answer now using the results already available. If anything remains, explain what you checked and what is missing, and offer to continue in the next message. Treat unchecked facts as unknown. Never describe a skipped lookup as attempted, failed or empty. Only report changes confirmed by a result. If uncertain, offer to check before retrying. Do not call or simulate tools.</context>",
        },
      ],
    };
  },
};
