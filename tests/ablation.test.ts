import { expect, test } from "bun:test";
import { cases } from "../evals/investigator/cases";

test("matched offline ablation isolates retrieval policies without a gateway or external database", async () => {
  const child = Bun.spawn(["bun", "run", "eval:ablation"], {
    env: {
      ...process.env,
      DATABASE_URL: "invalid",
      DATABASE_URL_UNPOOLED: "invalid",
      TEST_DATABASE_URL: "invalid",
      AI_GATEWAY_API_KEY: "",
      VERCEL_OIDC_TOKEN: "",
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  const output = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  const file = output.trim().split("\n").at(-1);
  if (!file?.startsWith("evals/results/investigator-ablation-offline-"))
    throw Error(output);
  const report = await Bun.file(file).json();
  expect(report.judge).toBeNull();
  expect(report.controls).toEqual([
    "access",
    "correction",
    "injection isolation",
    "booking recovery",
  ]);
  expect(report.results).toHaveLength(cases.length * 3);
  for (const [i, c] of cases.entries()) {
    const trio = report.results.slice(3 * i, 3 * i + 3);
    expect(trio[0].arm).toBe(["single", "fixed", "adaptive"][i % 3]);
    const [adaptive, fixed, single] = trio.sort(
      (a: { arm: string }, b: { arm: string }) => a.arm.localeCompare(b.arm),
    );
    for (const r of trio) {
      expect(r.question).toEqual(c.question);
      expect(r.metrics.leaked).toBe(false);
      expect(r.outcome.report.counts).toEqual(adaptive.outcome.report.counts);
    }
    expect(single.metrics.modelCalls).toBe(1);
    expect(single.progress).toEqual([]);
    expect(single.outcome.report.evidence).toEqual([]);
    expect(fixed.metrics.modelCalls).toBe(c.scope === "empty" ? 0 : 1);
    expect(
      fixed.progress
        .filter((p: { status: string }) => p.status === "running")
        .map((p: { tool: string }) => p.tool),
    ).toEqual([
      "comparePeriods",
      "toolPerformance",
      "scan",
      ...(c.scope === "empty" ? [] : ["inspect", "finish"]),
    ]);
    expect(adaptive.errors).toEqual([]);
  }
  expect(JSON.stringify(report)).not.toContain("PRIVATE_EVAL_80413");
});
