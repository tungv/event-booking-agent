import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { projectId, orgId } = JSON.parse(
  readFileSync(".vercel/project.json", "utf8"),
);
function metadata(path: string) {
  return JSON.parse(
    execFileSync("vercel", ["api", path, "--scope", orgId], {
      encoding: "utf8",
    }),
  );
}
const variables: { key: string; target: string[] }[] = metadata(
  `/v10/projects/${projectId}/env`,
).envs;
const domains: {
  name: string;
  verified: boolean;
  gitBranch?: string;
  redirect?: string;
}[] = metadata(`/v9/projects/${projectId}/domains`).domains;
function fail(message: string) {
  console.error(message);
  process.exitCode = 1;
}
if (
  !domains.some(
    (d) =>
      d.verified &&
      !d.gitBranch &&
      !d.redirect &&
      !d.name.endsWith(".vercel.app"),
  )
) {
  fail("No verified custom production domain.");
}
for (const key of [
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "PRODUCTION_DATABASE_HOST",
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "CLERK_SECRET_KEY",
  "BLOB_READ_WRITE_TOKEN",
  "TOOL_APPROVAL_SECRET",
  "CRON_SECRET",
  "MCP_PUBLIC_ORIGIN",
  "MCP_CLERK_ISSUER",
]) {
  const entries = variables.filter(
    (v) => v.key === key && v.target.includes("production"),
  );
  if (!entries.length) fail(`Missing production setting ${key}`);
  for (const { target } of entries) {
    const shared = target.filter(
      (t) =>
        t !== "production" &&
        !(
          t === "preview" &&
          (key.startsWith("DATABASE_URL") || key === "PRODUCTION_DATABASE_HOST")
        ),
    );
    if (shared.length)
      fail(`${key} shares production scope with ${shared.join(", ")}`);
  }
}
for (const { key, target } of variables) {
  if (
    ["TEST_DATABASE_URL", "DESIGN_SERVER"].includes(key) &&
    target.includes("production")
  )
    fail(`Remove ${key} from production`);
}
if (!process.exitCode)
  console.log(
    "Vercel domain and variable scopes passed. Values and service connectivity were not checked.",
  );
