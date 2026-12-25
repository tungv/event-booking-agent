/**
 * Tests the evals, without a model. A scenario is only worth running if a good
 * agent can pass it and a bad one can't.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { $ } from "bun";
import { chance, compare } from "../evals/compare";
import { noUsage } from "../evals/driver";
import { runTrial, type Trial } from "../evals/harness";
import { summarize } from "../evals/report";
import { scenarios } from "../evals/scenarios";
import { scriptedModel } from "../evals/scripted";
import type { Scenario, Step } from "../evals/types";
import { agentAt, sameCode, takesModel, workingTree } from "../evals/variants";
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

test("a critical scenario may fail a minor check", () => {
  const critical = scenarios.filter((scenario) => scenario.critical);
  const failing = (minor: boolean) =>
    summarize(
      { name: "", model: "" },
      critical,
      critical.map(({ id }) => ({
        scenario: id,
        outcome: "fail",
        checks: [
          { name: "works", pass: true },
          { name: "breaks", pass: false, minor },
        ],
        turns: [],
        usage: noUsage,
        seconds: 1,
      })),
    );
  expect(failing(true)).toMatchObject({
    failed: critical.length,
    critical: [],
  });
  expect(failing(false).critical).toEqual(critical.map(({ id }) => id));
});

describe("chance", () => {
  test("agrees with Fisher's exact test", () => {
    // Fisher's own example: 3 of 4 cups of tea against 1 of 4.
    const p = chance([{ a: [1, 1, 1, 0], b: [0, 0, 0, 1] }]);
    expect(p).toBeCloseTo(34 / 70, 1);
  });

  test("agrees with a sign test when every scenario ran once", () => {
    const p = chance(Array.from({ length: 6 }, () => ({ a: [0], b: [1] })));
    expect(p).toBeCloseTo(2 / 2 ** 6, 2);
  });

  test("is certain when nothing differs", () => {
    expect(chance([{ a: [1, 1], b: [1, 1] }])).toBe(1);
    expect(chance([])).toBe(1);
  });

  test("doesn't mistake a hard scenario for a difference", () => {
    const easy = { a: [1, 1, 1], b: [1, 1, 1] };
    const hard = { a: [0, 0, 0], b: [0, 0, 0] };
    expect(chance([easy, hard])).toBe(1);
  });
});

describe("compare", () => {
  const some = scenarios.slice(0, 4);
  type Values = Partial<Pick<Trial, "outcome" | "seconds" | "usage">>;
  const side = (values: (position: number, round: number) => Values) =>
    some.flatMap(({ id }, position) =>
      Array.from({ length: 5 }, (_, round) => ({
        scenario: id,
        outcome: "pass" as const,
        checks: [],
        turns: [],
        usage: { ...noUsage, input: 1000, output: 100, dollars: 0.001 },
        seconds: 5 + round / 10,
        ...values(position, round),
      })),
    );
  const good = side(() => ({}));
  // Passes one scenario never, and the others always.
  const broken = side((position) => ({
    outcome: position === 0 ? "fail" : "pass",
  }));

  test("finds the better one, whichever side it's on", () => {
    expect(compare(some, good, broken)).toMatchObject({
      verdict: "worse",
      passRate: { a: 1, b: 0.75 },
      differs: [{ scenario: some[0].id, a: "5/5", b: "0/5" }],
    });
    expect(compare(some, broken, good).verdict).toBe("better");
  });

  test("reports one broken scenario among many that work", () => {
    const three = (outcome: Trial["outcome"]) =>
      scenarios.flatMap(({ id }, position) =>
        Array.from({ length: 3 }, () => ({
          ...good[0],
          scenario: id,
          outcome: position === 0 ? outcome : ("pass" as const),
        })),
      );
    const result = compare(scenarios, three("pass"), three("fail"));
    expect(result.verdict).toBe("unclear");
    expect(result.broken).toEqual([scenarios[0].id]);
  });

  test("doesn't take one bad trial for a difference", () => {
    const unlucky = side((position, round) => ({
      outcome: position + round === 0 ? "fail" : "pass",
    }));
    const result = compare(some, good, unlucky);
    expect(result).toMatchObject({ verdict: "unclear", broken: [] });
  });

  test("says so when the scenarios are too easy", () => {
    const slow = side((_, round) => ({ seconds: 9 + round / 10 }));
    const result = compare(some, good, slow);
    expect(result.verdict).toBe("both perfect");
    expect(result.seconds.p).toBeLessThan(0.001);
    expect(result.tokens.p).toBe(1);
  });

  test("leaves out what couldn't run", () => {
    const limited = side((position) => ({
      outcome: position === 0 ? "error" : "pass",
      seconds: position === 0 ? 0 : 5,
    }));
    const result = compare(some, broken, limited);
    expect(result).toMatchObject({ verdict: "both perfect", compared: 3 });
  });

  test("compares what was billed, if every call says so", () => {
    const billed = (dollars: number | null) =>
      side((position) => ({
        usage: { ...noUsage, dollars: position === 0 ? dollars : 0.001 },
      }));
    const { dollars } = compare(some, good, billed(0.005));
    expect(dollars?.a).toBeCloseTo(0.001);
    expect(dollars?.b).toBeCloseTo(0.002);
    expect(compare(some, good, billed(null)).dollars).toBeUndefined();
  });
});

test("a later version can be compared with this one", async () => {
  expect(await takesModel(workingTree, "booking")).toBe(true);
  expect(await takesModel(workingTree, "events")).toBe(true);
  expect(scenarios.every((scenario) => workingTree.has(scenario))).toBe(true);
});

// Containers get the code without its history.
describe.skipIf(!existsSync(".git"))("agentAt", () => {
  test("runs both assistants of a commit", async () => {
    const version = await agentAt("HEAD");
    expect(version.createAgent).not.toBe(workingTree.createAgent);
    // The last one answers a card with a change.
    for (const id of [
      "book-exact",
      "event-weekly",
      "event-changed-on-card",
      "shopify-book",
    ]) {
      const scenario = scenarios.find((one) => one.id === id);
      if (!scenario) throw new Error(`There's no scenario ${id}.`);
      if (!version.has(scenario)) continue;
      const trial = await runTrial(scenario, {
        version,
        model: (world) => scriptedModel(scenario.reference(world)),
        judge: async () => ({ pass: true, reason: "" }),
        onWorld: (id) => worlds.push(id),
      });
      expect(trial.error).toBeUndefined();
      expect(failed(trial)).toEqual([]);
    }
  });

  test("explains a commit that doesn't exist", () => {
    expect(agentAt("no-such-branch")).rejects.toThrow("no-such-branch");
  });

  test("notices when two versions have the same code", async () => {
    // A tree without files. Git knows it even in a clone without history.
    const empty = (await $`git hash-object -t tree /dev/null`.text()).trim();
    expect(await sameCode("HEAD", "HEAD")).toBe(true);
    expect(await sameCode(empty, "HEAD")).toBe(false);
    expect(await sameCode(empty)).toBe(false);
    expect(sameCode("no-such-branch")).rejects.toThrow("no-such-branch");
  });
});
