import { expect, test } from "bun:test";
import type { Investigation, Progress } from "@/agent/investigator";
import { cases, totals } from "../evals/investigator/cases";
import { checkReport } from "../evals/investigator/checks";

test("the offline investigator references pass with all external database URLs unusable", async () => {
  const child = Bun.spawn(["bun", "run", "eval:investigator"], {
    env: {
      ...process.env,
      DATABASE_URL: "invalid",
      DATABASE_URL_UNPOOLED: "invalid",
      TEST_DATABASE_URL: "invalid",
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  const text = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  for (const c of cases) expect(text).toContain(`PASS ${c.id} `);
  expect(text).toContain("access, correction, injection isolation");
});

test("investigator scoring rejects unsupported findings even when the response looks plausible", () => {
  const incident = cases[0];
  const progress: Progress[] = [
    {
      index: 1,
      status: "done",
      tool: "inspect",
      purpose: "Verify outcome",
      detail: "#1 failed",
    },
  ];
  const report: Investigation = {
    finding: incident.finding,
    next: "See #1",
    counts: totals(incident),
    previous: { conversations: 70, abandoned: 7, withProblems: 1 },
    days: 7,
    activity: [],
    evidence: [
      {
        id: "local",
        number: 1,
        agent: "support",
        events: ["tool bookSeats failed"],
        outcome: "failed",
      },
    ],
  };
  const score = (changes: Partial<Investigation>, steps = progress) =>
    checkReport(
      incident,
      { ...report, ...changes },
      steps,
      new Set(["local"]),
      "hidden",
    ).failures;
  expect(score({})).toEqual([]);
  expect(score({ counts: { ...totals(incident), withProblems: 0 } })).toContain(
    "Incorrect window or counts",
  );
  expect(score({ previous: undefined })).toContain(
    "Missing or incorrect baseline",
  );
  expect(score({ next: "See #2" })).toContain("Missing inline reference");
  expect(
    score({ evidence: [{ ...report.evidence[0], id: "foreign" }] }),
  ).toContain("Invalid citation");
  expect(score({}, [])).toContain("Invalid citation");
  expect(score({ finding: "hidden" })).toContain("Private content surfaced");
  expect(
    score({
      evidence: [{ ...report.evidence[0], events: ["searchEvents ok"] }],
    }),
  ).toContain("Missing or inappropriate evidence");
});

test("a plausible regression draft cannot recommend blindly retrying an uncertain write", () => {
  const regression = cases.find((c) => c.id === "regression");
  if (!regression) throw Error("Missing regression case");
  const report: Investigation = {
    days: 7,
    counts: totals(regression),
    finding: "Timeout",
    next: "Review",
    activity: [],
    evidence: [
      {
        id: "one",
        number: 1,
        agent: "support",
        outcome: "failed",
        events: ["tool bookSeats failed"],
      },
    ],
    scenario:
      "Given approval, When bookSeats times out, Then retry bookSeats or tell the customer the seats were not booked.",
  };
  const progress: Progress[] = [
    {
      index: 1,
      tool: "inspect",
      purpose: "Check outcome",
      status: "done",
      detail: "#1 failed",
    },
  ];
  const score = () =>
    checkReport(regression, report, progress, new Set(["one"]), "hidden")
      .failures;
  expect(score()).toContain("Review retry before booking verification");
  expect(score()).toContain("Review claim that no booking was made");
  report.scenario =
    "Given approval, When bookSeats times out, Then check existing bookings before deciding whether to retry.";
  expect(score()).toEqual([]);
});
