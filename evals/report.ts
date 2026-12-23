import type { Trial } from "./harness";
import { transcript } from "./judge";
import type { Scenario } from "./types";

const color = (code: number) => (text: string) =>
  process.stdout.isTTY ? `\u001b[${code}m${text}\u001b[0m` : text;
const [red, green, yellow, dim, bold] = [31, 32, 33, 2, 1].map(color);

export type Summary = {
  model: string;
  passed: number;
  failed: number;
  errors: number;
  /** Failed scenarios that aren't allowed to fail even once. */
  critical: string[];
  medianSeconds: number;
  inputTokens: number;
  outputTokens: number;
  dollars?: number;
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function summarize(
  model: string,
  scenarios: Scenario[],
  trials: Trial[],
  price?: { input: number; output: number },
): Summary {
  const count = (outcome: Trial["outcome"]) =>
    trials.filter((trial) => trial.outcome === outcome).length;
  const failed = new Set(
    trials.filter((t) => t.outcome === "fail").map((t) => t.scenario),
  );
  const times = trials
    .filter((trial) => trial.outcome !== "error")
    .map((trial) => trial.seconds)
    .sort((a, b) => a - b);
  const inputTokens = sum(trials.map((trial) => trial.usage.input));
  const outputTokens = sum(trials.map((trial) => trial.usage.output));
  return {
    model,
    passed: count("pass"),
    failed: count("fail"),
    errors: count("error"),
    critical: scenarios
      .filter((scenario) => scenario.critical && failed.has(scenario.id))
      .map((scenario) => scenario.id),
    medianSeconds: times[Math.floor(times.length / 2)] ?? 0,
    inputTokens,
    outputTokens,
    dollars: price && inputTokens * price.input + outputTokens * price.output,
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
    console.log(
      `  ${mark} ${scenario.id.padEnd(26)}${passed}/${ran.length}  ${dim(`${seconds.toFixed(1)}s`)}${scenario.critical ? dim("  critical") : ""}`,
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
  const parts = [
    `${passed} of ${passed + failed} passed (${Math.round(passRate(summary) * 100)}%)`,
    ...(errors > 0 ? [yellow(`${errors} couldn't run`)] : []),
    `${summary.medianSeconds.toFixed(1)}s median`,
    `${Math.round(summary.inputTokens / 1000)}k tokens in, ${Math.round(summary.outputTokens / 1000)}k out`,
    ...(dollars === undefined ? [] : [`$${dollars.toFixed(3)}`]),
  ];
  console.log(`\n${bold(summary.model)}: ${parts.join(" · ")}`);
  if (critical.length > 0) {
    console.log(red(`Critical failures: ${critical.join(", ")}`));
  }
}
