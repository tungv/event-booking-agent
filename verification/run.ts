import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "doorlist-tla-"));
const model = (name: string) => `verification/${name}.tla.ts`;
function check(file: string, trace?: string) {
  const result = Bun.spawnSync([
    process.execPath,
    "node_modules/tla/dist/cli.js",
    file,
    ...(trace ? ["--trace", trace] : []),
  ]);
  const output = result.stdout.toString() + result.stderr.toString();
  console.log(output);
  if (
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
  check(model("overflow"));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
