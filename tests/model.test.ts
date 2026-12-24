/** What happens when the model turns requests away. */
import { expect, test } from "bun:test";
import { APICallError, generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { tooBusy } from "@/agent/busy";
import { impatient } from "@/agent/model";
import { resultOf } from "../evals/scripted";

const failure = (statusCode: number) =>
  new APICallError({
    message: `Status ${statusCode}`,
    url: "https://example.com",
    requestBodyValues: {},
    statusCode,
    // The SDK would wait this long, and people would see nothing.
    responseHeaders: { "retry-after": "39" },
  });

/** Fails this many times, and then answers. */
function ask(failures: number, statusCode = 429) {
  let calls = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      if (++calls <= failures) throw failure(statusCode);
      return resultOf({ say: "Hello" }, "call");
    },
  });
  const answer = generateText({
    model: impatient(model, [1, 1]),
    prompt: "Hi",
    maxRetries: statusCode === 429 ? 2 : 0,
  });
  return { answer, calls: () => calls };
}

test("a short rate limit goes unnoticed", async () => {
  const { answer, calls } = ask(2);
  expect((await answer).text).toBe("Hello");
  expect(calls()).toBe(3);
});

test("a long one says so soon, instead of waiting for it", async () => {
  const started = performance.now();
  const { answer, calls } = ask(99);
  await expect(answer).rejects.toThrow(tooBusy);
  expect(calls()).toBe(3);
  expect(performance.now() - started).toBeLessThan(2_000);
});

test("other errors stay what they are", async () => {
  const { answer, calls } = ask(99, 400);
  await expect(answer).rejects.toThrow("Status 400");
  expect(calls()).toBe(1);
});
