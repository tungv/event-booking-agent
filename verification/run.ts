import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "doorlist-tla-"));
const model = (name: string) => `verification/${name}.tla.ts`;
function check(file: string, trace?: string, expected?: string) {
  const result = Bun.spawnSync([
    process.execPath,
    "node_modules/tla/dist/cli.js",
    file,
    ...(trace ? ["--trace", trace] : []),
  ]);
  const output = result.stdout.toString() + result.stderr.toString();
  console.log(output);
  if (
    expected &&
    result.exitCode === 12 &&
    output.includes(`Invariant ${expected} is violated.`)
  ) {
    console.warn(`Known counterexample #43: ${expected}`);
    return;
  }
  if (
    expected ||
    result.exitCode !== 0 ||
    !output.includes(
      trace
        ? "The spec allows the trace"
        : "Model checking completed. No error has been found.",
    )
  ) {
    throw Error(`Unexpected TLA result for ${file} (exit ${result.exitCode})`);
  }
}
// Run each open property independently so one failure cannot hide another.
function known(name: string, property: string, expression: string) {
  const file = join(dir, `${property}.tla.ts`);
  writeFileSync(
    file,
    readFileSync(model(name), "utf8") +
      `\nexport const ${property}=()=>${expression}\n`,
  );
  check(file, undefined, property);
}
try {
  const env: NodeJS.ProcessEnv = { ...process.env, TLA_TRACE_DIR: dir };
  for (const key of [
    "DATABASE_URL",
    "DATABASE_URL_UNPOOLED",
    "TEST_DATABASE_URL",
  ])
    delete env[key];
  const result = Bun.spawnSync(
    [
      process.execPath,
      "--no-env-file",
      "test",
      "tests/payments.test.ts",
      "-t",
      "^TLA ",
    ],
    { env, stdout: "inherit", stderr: "inherit" },
  );
  if (result.exitCode !== 0) throw Error("Payment trace generation failed");
  for (const name of ["seats", "refund", "checkout"]) {
    check(model(name), join(dir, `${name}.json`));
    check(model(name));
  }
  check(model("series"));
  known(
    "refund",
    "consistentDecision",
    'status!=="refund_declined" || sent===0',
  );
  known(
    "checkout",
    "accounted",
    "!(checked && replaced && oldPaid && !recorded && refunds===0)",
  );
  known(
    "checkout",
    "singleCharge",
    "!(checked && replaced && oldPaid && currentPaid && refunds===0)",
  );
  check(model("overflow"), undefined, "validDates");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
