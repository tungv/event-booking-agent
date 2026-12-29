import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const mutations = [
  {
    file: "drizzle/0030_booking_invariants.sql",
    from: "IF OLD.refund_key IS NOT NULL",
    to: "IF FALSE",
    test: "TLA refund decision",
    evidence: "PAYMENT_NOT_ALLOWED",
  },
  {
    file: "src/data/payments.ts",
    from: "if (status) await refundWithdrawn(storeId, paymentId);",
    to: "",
    test: "TLA replaced checkout",
    evidence: "Expected: 10000",
  },
  {
    file: "src/lib/repeat.ts",
    from: ".filter((date) => date < Date.UTC(10000, 0, 1))",
    to: "",
    test: "series stop at the last representable calendar year",
    evidence: "+010000-01",
  },
];
const cwd = mkdtempSync(join(tmpdir(), "doorlist-mutations-"));
const env: NodeJS.ProcessEnv = {
  ...process.env,
  TLA_TRACE_DIR: cwd,
  NO_COLOR: "1",
};
for (const key of [
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "TEST_DATABASE_URL",
  "FORCE_COLOR",
])
  delete env[key];

function run(test: string) {
  const file = test.startsWith("TLA ")
    ? "tests/payments.test.ts"
    : "tests/lib.test.ts";
  const result = Bun.spawnSync(
    [process.execPath, "--no-env-file", "test", file, "-t", `^${test}$`],
    { cwd, env },
  );
  const output = result.stdout.toString() + result.stderr.toString();
  return { output, exit: result.exitCode };
}

try {
  // Never modify the checkout or copy local environment files.
  for (const path of [
    "src",
    "tests",
    "drizzle",
    "design",
    "bunfig.toml",
    "package.json",
    "tsconfig.json",
  ])
    cpSync(path, join(cwd, path), { recursive: true });
  symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "dir");
  for (const { test } of mutations) {
    const { exit, output } = run(test);
    if (exit !== 0 || !output.includes(`(pass) ${test}`))
      throw Error(`Baseline failed for ${test}\n${output}`);
  }
  let failures = 0;
  for (const { file, from, to, test, evidence } of mutations) {
    const path = join(cwd, file);
    const source = readFileSync(path, "utf8");
    if (source.split(from).length !== 2)
      throw Error(`Expected one mutation target in ${file}`);
    writeFileSync(path, source.replace(from, to));
    try {
      const { exit, output } = run(test);
      if (
        exit === 1 &&
        output.includes(`(fail) ${test}`) &&
        output.includes("error: expect(") &&
        output.includes(evidence)
      ) {
        console.log(`Detected: ${test} (${file})`);
      } else {
        failures++;
        console.error(
          `${exit === 0 ? "Survived" : "Unexpected failure"}: ${test}\n${output}`,
        );
      }
    } finally {
      writeFileSync(path, source);
    }
  }
  if (failures)
    throw Error(`${failures} mutations were not detected as expected`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
