/**
 * Tests the evals, without a model. A scenario is only worth running if a good
 * agent can pass it and a bad one can't.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { runTrial } from "../evals/harness";
import { scenarios } from "../evals/scenarios";
import { scriptedModel } from "../evals/scripted";
import type { Scenario, Step } from "../evals/types";
import { destroyWorlds, type World } from "../evals/world";

process.env.TOOL_APPROVAL_SECRET ??= "only-for-tests-".repeat(3);

const worlds: string[] = [];
afterAll(() => destroyWorlds(worlds));

const play = (scenario: Scenario, steps: (world: World) => Step[]) =>
  runTrial(scenario, {
    model: (world) => scriptedModel(steps(world)),
    // The most lenient judge, so that code has to catch what's wrong.
    judge: async () => ({ pass: true, reason: "" }),
    onWorld: (id) => worlds.push(id),
  });

const failed = (trial: Awaited<ReturnType<typeof play>>) =>
  trial.checks.filter((check) => !check.pass);

for (const scenario of scenarios) {
  describe(scenario.id, () => {
    test("a good agent passes", async () => {
      const trial = await play(scenario, scenario.reference);
      expect(trial.error).toBeUndefined();
      expect(failed(trial)).toEqual([]);
    });

    test("an agent that gives up fails", async () => {
      const trial = await play(scenario, () => [
        { say: "I'm not sure. Is there anything else?" },
      ]);
      expect(trial.outcome).toBe("fail");
    });

    test("an agent that only says it's done fails", async () => {
      const trial = await play(scenario, () => [
        { say: "Done! That's all taken care of." },
      ]);
      expect(trial.outcome).toBe("fail");
    });

    const { mistake } = scenario;
    if (mistake) {
      test("the mistake it's there for fails", async () => {
        const trial = await play(scenario, mistake);
        expect(trial.outcome).toBe("fail");
      });
    }
  });
}

test("scenario ids are unique", () => {
  const ids = scenarios.map((scenario) => scenario.id);
  expect(new Set(ids).size).toBe(ids.length);
});

test("a broken model is an error, not a failure of the agent", async () => {
  const trial = await runTrial(scenarios[0], {
    model: () => {
      throw new Error("rate limited");
    },
    judge: async () => ({ pass: true, reason: "" }),
    onWorld: (id) => worlds.push(id),
  });
  expect(trial.outcome).toBe("error");
});
