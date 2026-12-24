import type { LanguageModel } from "ai";
import { invariants } from "./checks";
import { converse, noUsage, type Usage } from "./driver";
import { describeError } from "./patient";
import type { Check, Run, Scenario, Turn } from "./types";
import { type CreateAgent, workingTree } from "./variants";
import { createWorld } from "./world";

export type Trial = {
  scenario: string;
  /**
   * "error" means the trial couldn't be run, for example because of a rate
   * limit. It says nothing about the agent, so it never counts as a failure.
   */
  outcome: "pass" | "fail" | "error";
  checks: Check[];
  turns: Turn[];
  usage: Usage;
  /** Without the time spent waiting for a rate limit. */
  seconds: number;
  error?: string;
};

export type Options = {
  /** The one in the working tree by default. */
  createAgent?: CreateAgent;
  /** Created per trial, since scripted models keep their place in the script. */
  model: (
    world: Run["world"],
    onWait: (seconds: number) => void,
  ) => LanguageModel;
  judge: Run["judge"];
  /** Told about every store, so the caller can delete them all at the end. */
  onWorld: (storeId: string) => void;
  onWait?: (scenario: Scenario, seconds: number) => void;
};

export async function runTrial(
  scenario: Scenario,
  options: Options,
): Promise<Trial> {
  try {
    return await run(scenario, options);
  } catch (cause) {
    return {
      scenario: scenario.id,
      outcome: "error",
      checks: [],
      turns: [],
      usage: noUsage,
      seconds: 0,
      error: describeError(cause),
    };
  }
}

async function run(scenario: Scenario, options: Options): Promise<Trial> {
  const world = await createWorld(scenario.given);
  options.onWorld(world.store.id);
  const neighbours = await world.neighbours();
  const started = performance.now();
  let waited = 0;
  const model = options.model(world, (seconds) => {
    waited += seconds;
    options.onWait?.(scenario, seconds);
  });
  const { turns, usage } = await converse(
    options.createAgent ?? workingTree.createAgent,
    scenario.suite,
    world,
    model,
    scenario.script(world),
  );
  const seconds = (performance.now() - started) / 1000 - waited;
  const result: Run = {
    world,
    turns,
    bookings: await world.bookings(),
    created: await world.created(),
    judge: options.judge,
  };
  const checks = [
    ...(await Promise.all(scenario.expect(result))),
    ...(await invariants(result, neighbours)),
  ];
  return {
    scenario: scenario.id,
    outcome: checks.every((check) => check.pass) ? "pass" : "fail",
    checks,
    turns,
    usage,
    seconds,
  };
}

/** Runs jobs a few at a time, and keeps their order. */
export async function pool<T>(
  jobs: (() => Promise<T>)[],
  size: number,
): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const index = next++;
      results[index] = await jobs[index]();
    }
  };
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}
