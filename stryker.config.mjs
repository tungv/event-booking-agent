import { readFileSync } from "node:fs";

// Locate the relevant statements again after edits instead of relying on line numbers.
function statement(file, text) {
  const lines = readFileSync(file, "utf8").split("\n");
  const matches = lines.flatMap((line, i) =>
    line.includes(text) ? [i + 1] : [],
  );
  if (matches.length !== 1)
    throw Error(`Review the mutation target for ${file}: ${text}`);
  return `${file}:${matches[0]}-${matches[0] + 1}:0`;
}

export default {
  mutate: [
    statement("src/data/payments.ts", "if (status) await refundWithdrawn("),
    statement("src/data/payments.ts", "if (!booking.key) {"),
    statement("src/lib/repeat.ts", ".filter((date) => date < Date.UTC("),
  ],
  testRunner: "command",
  commandRunner: {
    command: "bun --no-env-file verification/mutation-suite.ts",
  },
  coverageAnalysis: "off",
  reporters: ["progress", "clear-text", "html", "json"],
  ignorePatterns: [
    ".env*",
    ".next",
    ".vercel",
    "evals/results",
    "evals/.agents",
    "design/current.json",
  ],
  concurrency: 2,
  timeoutMS: 60000,
  thresholds: { high: 100, low: 80, break: 90 },
};
