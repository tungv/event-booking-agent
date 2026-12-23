import { APICallError, gateway, RetryError, wrapLanguageModel } from "ai";

/** A retry error hides the reason in its last attempt. */
const reason = (cause: unknown) =>
  RetryError.isInstance(cause) ? cause.lastError : cause;

const statusOf = (error: unknown) =>
  error instanceof Error && "statusCode" in error
    ? Number(error.statusCode)
    : undefined;

/** Rate limits, timeouts and outages. A bug in a scenario isn't one. */
function isTransient(cause: unknown): boolean {
  const error = reason(cause);
  const status = statusOf(error) ?? 0;
  return (
    [408, 409, 429].includes(status) ||
    status >= 500 ||
    (error instanceof Error &&
      /abort|timeout/i.test(`${error.name} ${error.message}`))
  );
}

/** How long a rate limit asks to wait, or a few seconds more every time. */
function delay(cause: unknown, attempt: number): number {
  const error = reason(cause);
  const response = error instanceof Error ? error.cause : undefined;
  const seconds = APICallError.isInstance(response)
    ? Number(response.responseHeaders?.["retry-after"])
    : Number.NaN;
  return (seconds > 0 ? Math.min(seconds, 60) : 5 * 2 ** attempt) * 1000;
}

// When a model takes requests again. Shared, so that one refusal pauses every
// trial, instead of each of them using up requests to find out.
const resumesAt = new Map<string, number>();

/**
 * The same model, but it waits when it's rate limited. Around each call and not
 * around the conversation, so that one busy minute doesn't start it over.
 */
export function patient(id: string, onWait?: (seconds: number) => void) {
  return wrapLanguageModel({
    model: gateway(id),
    middleware: {
      wrapGenerate: async ({ model, params }) => {
        for (let attempt = 0; ; attempt++) {
          const pause = (resumesAt.get(id) ?? 0) - Date.now();
          if (pause > 0) {
            // Spread out, or they'd all return in the same moment.
            const wait = pause + Math.random() * 5_000;
            onWait?.(wait / 1000);
            await Bun.sleep(wait);
          }
          try {
            return await model.doGenerate({
              ...params,
              abortSignal: AbortSignal.timeout(60_000),
            });
          } catch (cause) {
            if (attempt >= 5 || !isTransient(cause)) {
              // A plain error, or the SDK would start retrying as well.
              throw new Error(describeError(cause), { cause });
            }
            const until = Date.now() + delay(cause, attempt);
            resumesAt.set(id, Math.max(until, resumesAt.get(id) ?? 0));
          }
        }
      },
    },
  });
}

export function describeError(cause: unknown): string {
  const error = reason(cause);
  if (!(error instanceof Error)) return String(error);
  const [message] = error.message.split("\n");
  const status = statusOf(error);
  return `${status ? `${status} ` : ""}${message}`.slice(0, 200);
}
