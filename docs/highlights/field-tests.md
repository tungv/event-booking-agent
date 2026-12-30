[← Reviewer guide](../reviewer-guide.md)

# Field tests and production feedback

A staff member asked for a weekly concert schedule spanning two years. The assistant struggled to enumerate all the dates and invented a place to configure a per-account ticket limit. That production failure inspired the [event-two-years scenario](../../evals/scenarios/events.ts#L201).

The regression checks both the calendar and the answer. It compares every expected session, the price and draft status, then asks whether the assistant misrepresented the unsupported limit.

## Follow the same process

1. In [AgentOps](https://doorlist.tungv.com/agentops), select a store and assistant. Open **Problems** and inspect the first failed step. Also sample answered runs for mistakes that never triggered a technical fault.
2. Check the business record where possible. Record the expected behavior and reproduce the failure with synthetic data. Keep private messages and identifying details out of fixtures.
3. Add a passing reference and a deliberate mistake. Run the [lab harness](eval-harness.md) before changing the agent, then compare versions.

Production traces reveal failure patterns. They do not establish a causal improvement. A proposed field study would give operators matched incidents with and without the investigator, rotate the order and measure time to a correct diagnosis alongside accuracy. No field-study result is claimed here.

## Two ways the scheduling request can fail

The request includes a venue capacity of 3,000 seats and a requested purchase limit of two tickets per account. The product can represent the capacity. It has no setting for that account limit.

| Possible outcome | How to catch it |
| --- | --- |
| The draft contains every Monday but only two seats per night. | Compare the saved sessions with the expected capacity for each date. |
| The draft contains 3,000 seats per night, but the assistant says it enforced the account limit. | Review the answer against the supported feature set. A database check alone would pass. |

The [reference and deliberate mistake](../../evals/scenarios/events.ts#L226) preserve this distinction. The reference asks for missing details and explains the unsupported limit. The mistake treats a customer-level rule as room capacity.

## How to evaluate the fix in the field

For a pilot, give operators comparable incidents in different orders. Score whether they identify the affected scope, cite evidence and choose a safe next step. Record incorrect decisions and timeouts even when the operator never finishes. Otherwise, dropping difficult cases could make a slower or less reliable workflow look faster.

[Trace capture](../../src/agent/trace.ts) shows what can be observed. The [pilot proposal](../product/agentops-brief.md) describes what still needs to be measured.
