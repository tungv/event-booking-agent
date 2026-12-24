import type { Trial } from "./harness";
import type { Scenario } from "./types";

/** The same measurement on both sides, and how likely it is to be chance. */
export type Measure = { a: number; b: number; p: number };

export type Comparison = {
  verdict: "better" | "worse" | "unclear" | "both perfect";
  passRate: Measure;
  seconds: Measure;
  tokens: Measure;
  /** Only when every call on both sides says what it cost. */
  dollars?: Measure;
  /** Below this, a difference isn't put down to chance. */
  threshold: number;
  /** Scenarios that both sides ran. The others can't be compared. */
  compared: number;
  /** Scenarios that one side passed more often, as "passed/ran". */
  differs: { scenario: string; a: string; b: string }[];
  /**
   * Scenarios that A always passed and B never did. A single one hardly moves
   * the pass rate, and with 3 trials per side it can't get below p = 0.1.
   */
  broken: string[];
};

// With fewer, a scenario that varies looks broken too often.
const enoughToBreak = 3;

/** One scenario's values on both sides. */
type Pair = { a: number[]; b: number[] };

const sum = (values: number[]) => values.reduce((x, y) => x + y, 0);
const mean = (values: number[]) => sum(values) / values.length;

/** Always the same numbers, so that the same trials give the same answer. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/**
 * How often a difference this large shows up when there is none (a stratified
 * permutation test). If A and B are the same, it doesn't matter which of them a
 * trial belongs to, so this deals the trials out again many times and counts.
 * Only within a scenario, because some are harder or take longer than others.
 */
export function chance(pairs: Pair[], shuffles = 10_000): number {
  const random = seeded(1);
  const strata = pairs.map(({ a, b }) => {
    const values = [...a, ...b];
    return { values, size: a.length, total: sum(values) };
  });
  const difference = () => {
    let result = 0;
    for (const { values, size, total } of strata) {
      let first = 0;
      for (let i = 0; i < size; i++) first += values[i];
      result += (total - first) / (values.length - size) - first / size;
    }
    return Math.abs(result);
  };

  // A little less, because adding in another order rounds differently.
  const observed = difference() * (1 - 1e-9);
  let asLarge = 0;
  for (let round = 0; round < shuffles; round++) {
    for (const { values, size } of strata) {
      for (let i = 0; i < size; i++) {
        const j = i + Math.floor(random() * (values.length - i));
        [values[i], values[j]] = [values[j], values[i]];
      }
    }
    if (difference() >= observed) asLarge++;
  }
  return (asLarge + 1) / (shuffles + 1);
}

/** Compares B with A, scenario by scenario. */
export function compare(
  scenarios: Scenario[],
  a: Trial[],
  b: Trial[],
  // The more versions are compared with A, the likelier a lucky one.
  candidates = 1,
): Comparison {
  // One that couldn't run says nothing about the agent.
  const ran = (trials: Trial[], { id }: Scenario) =>
    trials.filter((t) => t.scenario === id && t.outcome !== "error");
  const both = scenarios
    .map((scenario) => ({
      scenario: scenario.id,
      a: ran(a, scenario),
      b: ran(b, scenario),
    }))
    .filter((row) => row.a.length > 0 && row.b.length > 0);

  // Every scenario counts the same, however many of its trials could run.
  const measure = (of: (trial: Trial) => number): Measure => {
    const pairs = both.map((row) => ({ a: row.a.map(of), b: row.b.map(of) }));
    return {
      a: pairs.length ? mean(pairs.map((pair) => mean(pair.a))) : 0,
      b: pairs.length ? mean(pairs.map((pair) => mean(pair.b))) : 0,
      p: chance(pairs),
    };
  };

  const billed = both
    .flatMap((row) => [...row.a, ...row.b])
    .every(({ usage }) => usage.dollars !== null);
  const threshold = 0.05 / candidates;
  const passed = (trials: Trial[]) =>
    trials.filter((trial) => trial.outcome === "pass").length;
  const passRate = measure((trial) => (trial.outcome === "pass" ? 1 : 0));

  let verdict: Comparison["verdict"] = "unclear";
  if (passRate.p < threshold) {
    verdict = passRate.b > passRate.a ? "better" : "worse";
  } else if (passRate.a === 1 && passRate.b === 1) {
    verdict = "both perfect";
  }

  return {
    verdict,
    passRate,
    seconds: measure((trial) => trial.seconds),
    tokens: measure(({ usage }) => usage.input + usage.output),
    dollars: billed ? measure(({ usage }) => usage.dollars ?? 0) : undefined,
    threshold,
    compared: both.length,
    differs: both
      .filter(
        (row) => passed(row.a) / row.a.length !== passed(row.b) / row.b.length,
      )
      .map((row) => ({
        scenario: row.scenario,
        a: `${passed(row.a)}/${row.a.length}`,
        b: `${passed(row.b)}/${row.b.length}`,
      })),
    broken: both
      .filter(
        (row) =>
          Math.min(row.a.length, row.b.length) >= enoughToBreak &&
          passed(row.a) === row.a.length &&
          passed(row.b) === 0,
      )
      .map((row) => row.scenario),
  };
}
