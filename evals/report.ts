import type { Comparison, Measure } from "./compare";
import type { Trial } from "./harness";
import { transcript } from "./judge";
import type { Scenario } from "./types";

const color = (code: number) => (text: string) =>
  process.stdout.isTTY ? `\u001b[${code}m${text}\u001b[0m` : text;
const [red, green, yellow, dim, bold] = [31, 32, 33, 2, 1].map(color);

export type Summary = {
  name: string;
  model: string;
  passed: number;
  failed: number;
  errors: number;
  /** Failed scenarios that aren't allowed to fail even once. */
  critical: string[];
  medianSeconds: number;
  calls: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  /** What the agent's calls were billed at, without the judge's. */
  dollars: number | null;
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
/** Unknown as soon as one part is, instead of too low. */
const total = (values: (number | null)[]) =>
  values.reduce((a, b) => (a === null || b === null ? null : a + b), 0);
/** For 1,000 of them, since one costs too little to read. */
const perThousand = (dollars: number, count: number) =>
  `$${((dollars / count) * 1000).toFixed(2)}`;

export function summarize(
  { name, model }: Pick<Summary, "name" | "model">,
  scenarios: Scenario[],
  trials: Trial[],
): Summary {
  const count = (outcome: Trial["outcome"]) =>
    trials.filter((trial) => trial.outcome === outcome).length;
  const damaged = new Set(
    trials
      .filter((t) => t.outcome === "fail")
      .filter((t) => t.checks.some((check) => !check.pass && !check.minor))
      .map((t) => t.scenario),
  );
  const times = trials
    .filter((trial) => trial.outcome !== "error")
    .map((trial) => trial.seconds)
    .sort((a, b) => a - b);
  const usage = trials.map((trial) => trial.usage);
  return {
    name,
    model,
    passed: count("pass"),
    failed: count("fail"),
    errors: count("error"),
    critical: scenarios
      .filter((scenario) => scenario.critical && damaged.has(scenario.id))
      .map((scenario) => scenario.id),
    medianSeconds: times[Math.floor(times.length / 2)] ?? 0,
    calls: sum(usage.map(({ calls }) => calls)),
    inputTokens: sum(usage.map(({ input }) => input)),
    cachedTokens: sum(usage.map(({ cached }) => cached)),
    outputTokens: sum(usage.map(({ output }) => output)),
    dollars: total(usage.map(({ dollars }) => dollars)),
  };
}

/** Of the trials that ran. One that couldn't says nothing about the agent. */
export const passRate = ({ passed, failed }: Summary) =>
  passed + failed === 0 ? 0 : passed / (passed + failed);

export function printTrials(
  scenarios: Scenario[],
  trials: Trial[],
  verbose: boolean,
) {
  let suite = "";
  for (const scenario of scenarios) {
    if (scenario.suite !== suite) {
      suite = scenario.suite;
      console.log(`\n${bold(suite)}`);
    }
    const all = trials.filter((trial) => trial.scenario === scenario.id);
    const ran = all.filter((trial) => trial.outcome !== "error");
    const passed = ran.filter((trial) => trial.outcome === "pass").length;
    const mark =
      ran.length === 0
        ? yellow("!")
        : passed === ran.length
          ? green("✓")
          : red("✗");
    const seconds = sum(ran.map((trial) => trial.seconds)) / (ran.length || 1);
    const dollars = total(ran.map((trial) => trial.usage.dollars));
    const cost = dollars ? `  ${perThousand(dollars, ran.length)}/1k` : "";
    console.log(
      `  ${mark} ${scenario.id.padEnd(26)}${passed}/${ran.length}  ${dim(`${seconds.toFixed(1)}s${cost}`)}${scenario.critical ? dim("  critical") : ""}`,
    );
    for (const trial of all) {
      if (trial.error)
        console.log(`      ${yellow("couldn't run")} ${trial.error}`);
      for (const check of trial.checks.filter((c) => !c.pass)) {
        console.log(
          `      ${red(check.name)}${check.detail ? `: ${check.detail}` : ""}`,
        );
      }
      if (trial.turns.length > 0 && (verbose || trial.outcome === "fail")) {
        const tools = trial.turns.flatMap((t) => t.tools).map((t) => t.name);
        const lines = `Tools: ${tools.join(", ") || "none"}\n${transcript(trial.turns)}`;
        console.log(dim(lines.replaceAll(/^/gm, "      │ ")));
      }
    }
  }
}

export function printSummary(summary: Summary) {
  const { passed, failed, errors, critical, dollars } = summary;
  const cached = summary.cachedTokens / (summary.inputTokens || 1);
  const parts = [
    `${passed} of ${passed + failed} passed (${Math.round(passRate(summary) * 100)}%)`,
    ...(errors > 0 ? [yellow(`${errors} couldn't run`)] : []),
    `${summary.medianSeconds.toFixed(1)}s median`,
    `${Math.round(summary.inputTokens / 1000)}k tokens in (${Math.round(cached * 100)}% cached), ${Math.round(summary.outputTokens / 1000)}k out`,
    ...(dollars ? [`$${dollars.toFixed(3)}`] : []),
    // A failed task was paid for too, so it makes the ones that passed dearer.
    ...(dollars && passed > 0
      ? [`${perThousand(dollars, passed)} per 1,000 passed`]
      : []),
  ];
  console.log(`\n${bold(summary.name)}: ${parts.join(" · ")}`);
  if (critical.length > 0) {
    console.log(red(`Critical failures: ${critical.join(", ")}`));
  }
}

/** "A" for the baseline, and "B", "C" and so on for what's compared with it. */
export const letter = (index: number) => String.fromCharCode(65 + index);

export function printComparison(
  comparison: Comparison,
  b: Summary,
  label: string,
) {
  const { passRate, seconds, tokens, dollars, threshold } = comparison;
  const cell = (text: string) => text.padStart(10);
  const print = (
    name: string,
    { a, b, p }: Measure,
    show: (value: number) => string,
    change: string,
  ) => {
    const chance = p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`;
    const note =
      p < threshold ? bold(chance) : dim(`${chance}, could be chance`);
    console.log(
      `  ${name.padEnd(10)}${cell(show(a))}${cell(show(b))}${cell(change)}  ${note}`,
    );
  };
  const signed = (value: number, unit: string) =>
    `${value > 0 ? "+" : ""}${Math.round(value)}${unit}`;
  const relative = ({ a, b }: Measure) =>
    a > 0 ? signed((b / a - 1) * 100, "%") : "";

  console.log(
    `\n${bold(`${label} against A`)}, per conversation, over ${comparison.compared} scenarios`,
  );
  console.log(dim(`  ${"".padEnd(10)}${cell("A")}${cell(label)}`));
  print(
    "passed",
    passRate,
    (value) => `${Math.round(value * 100)}%`,
    signed((passRate.b - passRate.a) * 100, " pts"),
  );
  print("time", seconds, (value) => `${value.toFixed(1)}s`, relative(seconds));
  print(
    "tokens",
    tokens,
    (value) => `${(value / 1000).toFixed(1)}k`,
    relative(tokens),
  );
  if (dollars) {
    print(
      "cost",
      dollars,
      (value) => `$${value.toFixed(4)}`,
      relative(dollars),
    );
  }
  for (const { scenario, a, b } of comparison.differs) {
    console.log(`  ${scenario.padEnd(28)}${a} → ${b}`);
  }

  const verdicts = {
    better: green(`${label} passes more often than A.`),
    worse: red(`${label} passes less often than A.`),
    unclear: yellow(
      `No proof that A or ${label} passes more often overall. That doesn't make them equal: a higher --repeat can find smaller differences.`,
    ),
    "both perfect": yellow(
      `A and ${label} passed everything, so these scenarios can't tell which one is better. Decide on time and cost, or add harder scenarios.`,
    ),
  };
  console.log(verdicts[comparison.verdict]);
  if (comparison.broken.length > 0) {
    console.log(
      red(
        `${label} broke what A always passed: ${comparison.broken.join(", ")}`,
      ),
    );
  }
  if (b.critical.length > 0) {
    console.log(
      red(`${label} failed what may never fail: ${b.critical.join(", ")}`),
    );
  }
}
