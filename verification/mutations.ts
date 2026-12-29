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
    related: [
      "staff decide on a refund with a key, which stays the same",
      "waits when Shopify fails, and then happens once",
    ],
    evidence: "PAYMENT_NOT_ALLOWED",
  },
  {
    file: "src/data/payments.ts",
    from: "if (status) await refundWithdrawn(storeId, paymentId);",
    to: "",
    test: "TLA replaced checkout",
    related: [
      "a late charge on an earlier draft is refunded once even after the replacement is paid",
    ],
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

function run() {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "--no-env-file",
      "test",
      "--concurrent",
      "--timeout",
      "30000",
    ],
    { cwd, env },
  );
  const output = result.stdout.toString() + result.stderr.toString();
  const summary = output.match(/^Ran (\d+) tests across (\d+) files/m)?.[0];
  // Bun repeats failing test names in its end-of-run summary.
  const failed = [
    ...new Set(
      [...output.matchAll(/^\(fail\) (.+?)(?: \[[^\]]+\])?$/gm)].map(
        (m) => m[1],
      ),
    ),
  ];
  console.log(summary ?? "Incomplete test run", failed);
  return { exit: result.exitCode, output, summary, failed };
}

try {
  // Copy the tracked project, including eval fixtures used by the full suite.
  const files = Bun.spawnSync(["git", "ls-files", "-z"]);
  if (files.exitCode !== 0) throw Error(files.stderr.toString());
  for (const path of files.stdout.toString().split("\0").filter(Boolean)) {
    if (!path.split("/").some((part) => part.startsWith(".env")))
      cpSync(path, join(cwd, path));
  }
  symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "dir");
  console.log("Baseline");
  const baseline = run();
  if (
    baseline.exit !== 0 ||
    !baseline.summary ||
    mutations.some(({ test }) => !baseline.output.includes(`(pass) ${test}`))
  )
    throw Error(`Baseline failed\n${baseline.output}`);
  let failures = 0;
  for (const { file, from, to, test, evidence, related = [] } of mutations) {
    const path = join(cwd, file);
    const source = readFileSync(path, "utf8");
    if (source.split(from).length !== 2)
      throw Error(`Expected one mutation target in ${file}`);
    writeFileSync(path, source.replace(from, to));
    try {
      console.log("Mutating", file);
      const { exit, output, summary, failed } = run();
      const allowed = [test, ...related];
      const assertion =
        output
          .split(`(fail) ${test}`)[0]
          .split(/^(?:\(pass\)|\(fail\))/m)
          .at(-1) ?? "";
      if (
        exit === 1 &&
        summary === baseline.summary &&
        failed.includes(test) &&
        failed.every((name) =>
          allowed.some(
            (title) => name === title || name.endsWith(` > ${title}`),
          ),
        ) &&
        !/^\s*\d+ errors?$/m.test(output) &&
        assertion.includes("error: expect(") &&
        assertion.includes(evidence)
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
