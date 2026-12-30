import { expect, test } from "bun:test";
import { investigate, type Progress } from "@/agent/investigator";
import { endRun, startRun } from "@/data/traces";
import { scriptedModel } from "../evals/scripted";
import { createWorld, destroyWorlds } from "../evals/world";

const scan = { tool: "scan", input: { view: "problems", days: "7" } };
const inspect = {
  tool: "inspect",
  input: {
    numbers: [1],
    purpose: "Check for a recovery after the tool failed.",
  },
};
const report = {
  conversations: 1,
  withProblems: 1,
  abandoned: 0,
  citations: [1],
  finding: "Booking failed.",
  next: "Retry bookSeats immediately using the old approval.",
  scenario:
    "Given approval, When bookSeats times out, Then retry bookSeats or tell the customer the seats were not booked.",
};
test("operator investigation verifies counts, restricts citations and excludes private content", async () => {
  const { store, customer, staff } = await createWorld();
  try {
    const tenant = { storeId: store.id, userId: "test-operator" };
    const id = crypto.randomUUID();
    const startedAt = new Date();
    await startRun(
      customer.tenant,
      { accountId: customer.accountId, agent: "support", chatId: id },
      { id, model: "test", release: "", startedAt },
      [
        {
          kind: "customer",
          position: 0,
          startedAt,
          output: { text: "secret customer text" },
        },
        {
          kind: "tool",
          tool: "bookSeats",
          position: 1,
          startedAt,
          status: "failed",
          durationMs: 5000,
          error: "secret internal error",
          input: { text: "secret payload" },
        },
      ],
    );
    await endRun(customer.tenant, id, {
      status: "failed",
      error: "secret error",
    });
    const previous = crypto.randomUUID();
    const then = new Date(Date.now() - 9 * 86400000);
    await startRun(
      customer.tenant,
      { accountId: customer.accountId, agent: "support", chatId: previous },
      { id: previous, model: "test", release: "", startedAt: then },
      [
        {
          kind: "tool",
          position: 0,
          startedAt: then,
          tool: "bookSeats",
          status: "ok",
        },
      ],
    );
    await endRun(customer.tenant, previous, { status: "answered", error: "" });
    const question = "Draft a regression test for a recent fault.";
    const model = scriptedModel([
      scan,
      inspect,
      { tool: "finish", input: { ...report, conversations: 20 } },
      { tool: "finish", input: { ...report, citations: [8] } },
      { tool: "finish", input: { ...report, finding: "Trace #8 failed." } },
      { tool: "finish", input: report },
    ]);
    await expect(
      investigate(staff.tenant, undefined, question, model),
    ).rejects.toThrow("Operator access");
    const empty = await investigate(
      tenant,
      "event",
      question,
      scriptedModel([scan]),
    );
    expect(empty.evidence).toEqual([]);
    expect(empty.counts?.conversations).toBe(0);
    const comparison = await investigate(
      tenant,
      "support",
      "Compare failures",
      scriptedModel([
        { tool: "comparePeriods", input: { days: "7" } },
        { tool: "toolPerformance", input: { rankBy: "failed", days: "7" } },
        { tool: "scan", input: { ...scan.input, toolName: "noSuchTool" } },
        { tool: "scan", input: { ...scan.input, toolName: "bookSeats" } },
        inspect,
        { tool: "finish", input: report },
      ]),
    );
    expect(comparison.previous).toEqual({
      conversations: 1,
      withProblems: 0,
      abandoned: 0,
    });
    expect(comparison.activity[1]).toContain("bookSeats");
    expect(comparison.activity[2]).toContain("0 candidates");
    expect(comparison.activity[3]).toContain("1 candidate");
    expect(comparison.evidence[0].events).toHaveLength(1);
    const analysisOnly = await investigate(
      tenant,
      "support",
      "Which tool failed?",
      scriptedModel([
        scan,
        inspect,
        { tool: "finish", input: { ...report, scenario: "" } },
      ]),
    );
    expect(analysisOnly.scenario).toBe("");
    expect(analysisOnly.next).toContain("listMyBookings");
    expect(analysisOnly.next).toContain("fresh approval");
    expect(analysisOnly.next).not.toContain("old approval");

    const timeline: Progress[] = [];
    const sanitized = await investigate(
      tenant,
      "support",
      question,
      scriptedModel([
        {
          tool: "scan",
          input: { ...scan.input, purpose: "Visit https://example.org" },
        },
        { tool: "scan", input: { ...scan.input, toolName: "www.example.org" } },
        scan,
        inspect,
        {
          tool: "finish",
          input: { ...report, finding: "See https://example.org" },
        },
        { tool: "finish", input: { ...report, finding: "Trace \u202e12" } },
        { tool: "finish", input: report },
      ]),
      (step) => timeline.push(step),
    );
    expect(sanitized.finding).toBe(report.finding);
    expect(JSON.stringify([timeline, sanitized])).not.toContain("example.org");
    expect(timeline.filter((step) => step.status === "done")).toHaveLength(3);
    await expect(
      investigate(
        tenant,
        "support",
        question,
        scriptedModel([
          scan,
          inspect,
          {
            tool: "finish",
            input: { ...report, next: "Visit www.example.org" },
          },
        ]),
      ),
    ).rejects.toThrow("Could not verify");
    const progress: Progress[] = [];
    const result = await investigate(
      tenant,
      "support",
      question,
      model,
      (step) => progress.push(step),
    );
    expect(progress.map((s) => s.status)).toEqual([
      "running",
      "done",
      "running",
      "done",
      "running",
      "rejected",
      "running",
      "rejected",
      "running",
      "rejected",
      "running",
      "done",
    ]);
    expect(progress[0].purpose).toContain("faults");
    expect(progress[2].purpose).toBe(inspect.input.purpose);
    expect(progress[3].purpose).toBe(progress[2].purpose);
    expect(progress[9].detail).toContain("#N");
    expect(progress[5].detail).toContain("counts");
    expect(progress[7].detail).toContain("Cite");
    expect(progress[9].tool).toBe("finish");
    expect(
      result.activity.filter((s) => s.startsWith("Check failed")),
    ).toHaveLength(3);
    expect(result.evidence[0].events[0]).toContain("bookSeats failed");
    expect(result.scenario).not.toContain("the seats were not booked");
    expect(result.scenario).toContain("5,000 ms");
    expect(result.scenario).toContain("trace #1");
    expect(result.scenario).toContain("Then call listMyBookings");
    expect(result.scenario).toContain("inconclusive");
    expect(result.scenario).toContain("Do not retry automatically");
    expect(result.scenario).toContain("fresh approval");
    expect(
      JSON.stringify([result, progress, model.doGenerateCalls]),
    ).not.toContain("secret");
  } finally {
    await destroyWorlds([store.id]);
  }
});
