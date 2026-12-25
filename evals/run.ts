/**
 * Holds real conversations with the assistants and checks what they did.
 * See "Evals" in README.md.
 */
import { mkdir } from "node:fs/promises";
import { parseArgs } from "node:util";
import { generateText } from "ai";
import { compare } from "./compare";
import { pool, runTrial } from "./harness";
import { askJudge, type Rubric, rubrics, transcript } from "./judge";
import { describeError, patient } from "./patient";
import {
  letter,
  passRate,
  printComparison,
  printSummary,
  printTrials,
  summarize,
} from "./report";
import { scenarios } from "./scenarios";
import type { Scenario } from "./types";
import { agentAt, sameCode, type Variant, workingTree } from "./variants";
import { destroyWorlds } from "./world";

// They're about how a provider takes reasoning and token limits.
globalThis.AI_SDK_LOG_WARNINGS = false;

const { values: options } = parseArgs({
  options: {
    // Several, separated by commas, are compared with the first one.
    model: { type: "string", default: process.env.AGENT_MODEL },
    // A commit, branch or tag to compare the candidate with.
    baseline: { type: "string" },
    // Another one, or the working tree when it's left out.
    candidate: { type: "string" },
    // From another family than the agent's, so it doesn't grade its own style.
    judge: { type: "string", default: "openai/gpt-4.1-mini" },
    only: { type: "string", default: "" },
    // 1, or 3 to compare: one trial per side can hardly prove anything.
    repeat: { type: "string" },
    concurrency: { type: "string", default: "4" },
    "min-pass": { type: "string", default: "90" },
    "check-judge": { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
  },
});

const judge = patient(options.judge, (seconds) =>
  console.log(`  … the judge waits ${Math.round(seconds)}s for the rate limit`),
);

function number(
  name: "repeat" | "concurrency" | "min-pass",
  fallback?: number,
): number {
  const value = Number(options[name] ?? fallback);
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

/** The assistants at a commit, on the model they had unless there's another. */
async function versionAt(ref: string, otherModel?: string) {
  const { defaultModel, ...version } = await agentAt(ref).catch(
    (error: Error) => stop(error.message),
  );
  const model = otherModel ?? defaultModel;
  if (!model) {
    stop(`${version.name} doesn't say which model it runs on. Add --model.`);
  }
  return { ...version, model };
}

/** What to run. With more than one, the first is what the others are up against. */
async function chooseVariants(): Promise<Variant[]> {
  const models = options.model?.split(",").filter(Boolean) ?? [];
  const { defaultModel, ...current } = workingTree;
  if (options.baseline === undefined) {
    if (options.candidate !== undefined) {
      stop("--candidate needs a --baseline to compare it with.");
    }
    return (models.length > 0 ? models : [defaultModel]).map((model) => ({
      ...current,
      name: model,
      model,
    }));
  }
  // With both, there'd be no telling which of the two made the difference.
  if (models.length > 1) {
    stop("Compare either two models or, with --baseline, two versions.");
  }
  const [model] = models;
  const baseline = await versionAt(options.baseline, model);
  const candidate =
    options.candidate === undefined
      ? {
          ...current,
          name: "working tree",
          commit: undefined,
          model: model ?? defaultModel,
        }
      : await versionAt(options.candidate, model);
  if (await sameCode(baseline.commit, candidate.commit)) {
    console.log(
      `src is the same in ${baseline.name} and ${candidate.name}. This only shows how much the results vary by themselves.`,
    );
  }
  return [baseline, candidate];
}

async function evaluate(): Promise<boolean> {
  const words = options.only.split(",").filter(Boolean);
  const matching = scenarios.filter(
    ({ id, suite }) =>
      words.length === 0 ||
      words.some((word) => suite === word || id.includes(word)),
  );
  if (matching.length === 0) stop(`No scenario matches "${options.only}".`);

  const variants = await chooseVariants();
  // An older commit may not have the assistant that a scenario is about.
  const selected = matching.filter((scenario) =>
    variants.every((variant) => variant.has(scenario)),
  );
  if (selected.length < matching.length) {
    const lacking = variants.find(
      (variant) => !matching.every((scenario) => variant.has(scenario)),
    );
    const skipped = matching.length - selected.length;
    const notice = `${lacking?.name} doesn't have the event assistant or Shopify yet, so ${skipped} scenarios are left out.`;
    if (selected.length === 0) stop(notice);
    console.log(notice);
  }
  const comparing = variants.length > 1;
  const repeat = number("repeat", comparing ? 3 : 1);
  const concurrency = number("concurrency");
  const minimum = number("min-pass") / 100;
  const models = new Set([
    ...variants.map(({ model }) => model),
    options.judge,
  ]);
  await Promise.all([...models].map(preflight));

  console.log();
  for (const [index, { name, model }] of variants.entries()) {
    const label = comparing ? `${letter(index)}  ` : "";
    console.log(`${label}${name === model ? model : `${name} on ${model}`}`);
  }
  console.log(
    `${selected.length} scenarios × ${repeat}, judged by ${options.judge}`,
  );

  const storeIds: string[] = [];
  const run = async (scenario: Scenario, index: number) => {
    const version = variants[index];
    const label = comparing ? `${letter(index)} ` : "";
    const trial = await runTrial(scenario, {
      version,
      model: (_, onWait) => patient(version.model, onWait),
      judge: (rubric, turns) => askJudge(judge, rubric, transcript(turns)),
      onWorld: (id) => storeIds.push(id),
      onWait: ({ id }, seconds) =>
        console.log(
          `  … ${label}${id} waits ${Math.round(seconds)}s for the rate limit`,
        ),
    });
    const failed = trial.checks.filter((check) => !check.pass);
    const names = failed.map((check) => check.name).join(", ");
    console.log(
      `  ${label}${trial.outcome} ${scenario.id}${names && `: ${names}`}`,
    );
    return { index, trial };
  };

  // Side by side, so that a slow or overloaded hour affects all of them. They
  // take turns at going first, since the next one can profit from its cache.
  const order = variants.map((_, index) => index);
  const jobs = selected.flatMap((scenario, position) =>
    Array.from({ length: repeat }, (_, round) =>
      ((position + round) % 2 ? order.toReversed() : order).map(
        (index) => () => run(scenario, index),
      ),
    ).flat(),
  );
  const done = await pool(jobs, concurrency).finally(() =>
    destroyWorlds(storeIds),
  );

  const results = variants.map((variant, index) => {
    const trials = done
      .filter((result) => result.index === index)
      .map((result) => result.trial);
    return { summary: summarize(variant, selected, trials), trials };
  });
  const [baseline, ...candidates] = results;
  const comparisons = candidates.map((candidate) =>
    compare(selected, baseline.trials, candidate.trials, candidates.length),
  );

  for (const [index, { summary, trials }] of results.entries()) {
    if (comparing) console.log(`\n${letter(index)}  ${summary.name}`);
    printTrials(selected, trials, options.verbose);
  }
  for (const { summary } of results) printSummary(summary);
  for (const [index, comparison] of comparisons.entries()) {
    const { summary } = candidates[index];
    printComparison(comparison, summary, letter(index + 1));
  }

  const time = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const names = variants.map(({ name }) => name.replaceAll(/[^\w.-]+/g, "-"));
  const file = `evals/results/${time}-${names.join("-vs-")}.json`;
  await mkdir("evals/results", { recursive: true });
  await Bun.write(
    file,
    JSON.stringify(
      { judge: options.judge, variants: results, comparisons },
      null,
      2,
    ),
  );
  console.log(`\nSaved to ${file}`);

  // The baseline is what there is already. Only what might replace it has to be
  // good enough, but a comparison needs the trials of both.
  const judged = comparing ? candidates : results;
  return (
    results.every(({ summary }) => summary.errors === 0) &&
    judged.every(
      ({ summary }) =>
        summary.critical.length === 0 && passRate(summary) >= minimum,
    ) &&
    comparisons.every(
      ({ verdict, broken }) => verdict !== "worse" && broken.length === 0,
    )
  );
}

const ok = options["check-judge"] ? await checkJudge() : await evaluate();
// The app's database pool would keep the process alive.
process.exit(ok ? 0 : 1);
