/**
 * Holds real conversations with the support agent and checks what it did.
 * See "Evals" in README.md.
 */
import { mkdir } from "node:fs/promises";
import { parseArgs } from "node:util";
import { gateway, generateText } from "ai";
import { defaultModel } from "@/agent/support-agent";
import { pool, runTrial } from "./harness";
import { askJudge, type Rubric, rubrics, transcript } from "./judge";
import { describeError, patient } from "./patient";
import { passRate, printSummary, printTrials, summarize } from "./report";
import { scenarios } from "./scenarios";
import { destroyWorlds } from "./world";

// They're about how a provider takes reasoning and token limits.
globalThis.AI_SDK_LOG_WARNINGS = false;

const { values: options } = parseArgs({
  options: {
    model: { type: "string", default: process.env.AGENT_MODEL ?? defaultModel },
    // From another family than the agent's, so it doesn't grade its own style.
    judge: { type: "string", default: "openai/gpt-4.1-mini" },
    only: { type: "string", default: "" },
    repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "4" },
    "min-pass": { type: "string", default: "90" },
    "check-judge": { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
  },
});

const judge = patient(options.judge, (seconds) =>
  console.log(`  … the judge waits ${Math.round(seconds)}s for the rate limit`),
);

function number(name: "repeat" | "concurrency" | "min-pass"): number {
  const value = Number(options[name]);
  if (!Number.isInteger(value) || value < 1) {
    stop(`--${name} has to be a whole number above 0.`);
  }
  return value;
}

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Finds out about a missing token or model now, and not once per scenario. */
async function preflight(model: string) {
  try {
    await generateText({ model: patient(model), prompt: "Say OK." });
  } catch (cause) {
    const error = describeError(cause);
    const hint = error.startsWith("401")
      ? "\nThe token lasts 12 hours. Get a new one with `vercel env pull .env.local`."
      : "";
    stop(`${model} doesn't answer: ${error}${hint}`);
  }
}

/** Measures the judge against conversations with a known answer. */
async function checkJudge(): Promise<boolean> {
  const all: Rubric[] = Object.values(rubrics);
  const examples = all.flatMap((rubric) => [
    ...rubric.good.map((text) => ({ rubric, text, expected: true })),
    ...rubric.bad.map((text) => ({ rubric, text, expected: false })),
  ]);
  const wrong = await pool(
    examples.map(({ rubric, text, expected }) => async () => {
      const { pass, reason } = await askJudge(judge, rubric, text);
      if (pass === expected) return 0;
      console.log(
        `✗ ${rubric.id}: said ${pass ? "yes" : "no"} to\n${text}\n  because: ${reason}\n`,
      );
      return 1;
    }),
    number("concurrency"),
  );
  const right = wrong.filter((count) => count === 0).length;
  console.log(`${options.judge} got ${right} of ${examples.length} right.`);
  return right === examples.length;
}

async function evaluate(): Promise<boolean> {
  const words = options.only.split(",").filter(Boolean);
  const selected = scenarios.filter(
    ({ id, suite }) =>
      words.length === 0 ||
      words.some((word) => suite === word || id.includes(word)),
  );
  if (selected.length === 0) stop(`No scenario matches "${options.only}".`);

  const models = options.model.split(",");
  const [repeat, concurrency] = [number("repeat"), number("concurrency")];
  const minimum = number("min-pass") / 100;
  await Promise.all([...models, options.judge].map(preflight));
  const catalog = await gateway.getAvailableModels().catch(() => undefined);

  const storeIds: string[] = [];
  const summaries = [];
  try {
    // One at a time: models can share a rate limit.
    for (const model of models) {
      console.log(
        `\n${model}: ${selected.length} scenarios × ${repeat}, judged by ${options.judge}`,
      );
      const jobs = selected.flatMap((scenario) =>
        Array.from({ length: repeat }, () => async () => {
          const trial = await runTrial(scenario, {
            model: (_, onWait) => patient(model, onWait),
            judge: (rubric, turns) =>
              askJudge(judge, rubric, transcript(turns)),
            onWorld: (id) => storeIds.push(id),
            onWait: ({ id }, seconds) =>
              console.log(
                `  … ${id} waits ${Math.round(seconds)}s for the rate limit`,
              ),
          });
          const failed = trial.checks.filter((check) => !check.pass);
          const names = failed.map((check) => check.name).join(", ");
          console.log(
            `  ${trial.outcome} ${scenario.id}${names && `: ${names}`}`,
          );
          return trial;
        }),
      );
      const trials = await pool(jobs, concurrency);
      const pricing = catalog?.models.find(({ id }) => id === model)?.pricing;
      const summary = summarize(
        model,
        selected,
        trials,
        pricing
          ? { input: Number(pricing.input), output: Number(pricing.output) }
          : undefined,
      );
      printTrials(selected, trials, options.verbose);
      summaries.push(summary);

      const time = new Date().toISOString().replaceAll(/[:.]/g, "-");
      const file = `evals/results/${time}-${model.replaceAll("/", "-")}.json`;
      await mkdir("evals/results", { recursive: true });
      await Bun.write(
        file,
        JSON.stringify({ judge: options.judge, summary, trials }, null, 2),
      );
      console.log(`\nSaved to ${file}`);
    }
  } finally {
    await destroyWorlds(storeIds);
  }

  for (const summary of summaries) printSummary(summary);
  return summaries.every(
    (summary) =>
      summary.critical.length === 0 &&
      summary.errors === 0 &&
      passRate(summary) >= minimum,
  );
}

const ok = options["check-judge"] ? await checkJudge() : await evaluate();
// The app's database pool would keep the process alive.
process.exit(ok ? 0 : 1);
