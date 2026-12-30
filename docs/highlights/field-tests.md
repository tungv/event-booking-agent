[← Reviewer guide](../reviewer-guide.md)

# Field tests and production feedback

A staff member asked for a weekly concert schedule spanning two years. The assistant struggled to enumerate all the dates and invented a place to configure a per-account ticket limit. That production failure inspired the [event-two-years scenario](../../evals/scenarios/events.ts#L201).

The regression checks both the calendar and the answer. It compares every expected session, the price and draft status, then asks whether the assistant misrepresented the unsupported limit.

## Follow the same process

1. In [AgentOps](https://doorlist.tungv.com/agentops), select a store and assistant. Open **Problems** and inspect the first failed step. Also sample answered runs for mistakes that never triggered a technical fault.
2. Check the business record where possible. Record the expected behavior and reproduce the failure with synthetic data. Keep private messages and identifying details out of fixtures.
3. Add a passing reference and a deliberate mistake. Run the [lab harness](eval-harness.md) before changing the agent, then compare versions.

Production traces reveal failure patterns. They do not establish a causal improvement. A proposed field study would give operators matched incidents with and without the investigator, rotate the order and measure time to a correct diagnosis alongside accuracy. No field-study result is claimed here.

[Trace capture](../../src/agent/trace.ts) · [Operator manual](https://doorlist.tungv.com/agentops/docs) · [Pilot proposal](../product/agentops-brief.md)
