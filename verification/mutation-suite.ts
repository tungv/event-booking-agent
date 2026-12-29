import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const integration = [
  "tests/authorization.test.ts",
  "tests/payments.test.ts",
  "tests/settle-payments.test.ts",
  "tests/shopify-webhooks.test.ts",
];
const dir = mkdtempSync(join(tmpdir(), "doorlist-trace-"));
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
      ...(env.MUTATION_SUITE === "integration" ? integration : []),
      "--concurrent",
      "--timeout",
      "30000",
    ],
    { env, stdout: "inherit", stderr: "inherit" },
  );
  process.exitCode = result.exitCode ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
