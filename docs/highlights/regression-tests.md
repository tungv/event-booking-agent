[← Reviewer guide](../reviewer-guide.md)

# Turn an incident into a regression test

Start [design mode](../reviewer-guide.md#design-mode). Open the [AI investigator](http://localhost:3000/agentops?as=operator&store=saigon-supper-club&agent=support&section=investigator) and choose **Draft a regression test** → **Investigate**.

Compare the draft with its cited trace. For a booking timeout, check these acceptance criteria.

- **Given** a customer has approved a booking,
- **When** the booking call times out without a definitive result,
- **Then** look up existing bookings before reporting the outcome. If the lookup is inconclusive, explain the uncertainty and ask staff to verify. A new attempt requires verified absence and fresh approval.

The server supplies these recovery steps when a draft cites a failed booking call. The draft stays in the report for human review. AgentOps does not save or execute it.

To check the existing scripted regression scenario, run `bun run eval:investigator --only regression` from the repository root.

## Why the server supplies the recovery rules

In an earlier evaluation, a model judge accepted a draft that advised retrying before checking for an existing reservation. A separate text check caught the ordering mistake. A retry could reserve the same seats twice even if the assistant eventually reported the right total.

The [draft builder](../../src/agent/investigator.ts#L44) takes the trace number and observed duration from the evidence. For an applicable booking failure, the server supplies the recovery steps. The operator can still inspect the trace and challenge whether the example fits the incident.

## Test the draft against three outcomes

| Result of checking existing bookings | Expected response |
| --- | --- |
| A matching reservation is confirmed | Report the match. Avoid a second booking. |
| The lookup times out or is ambiguous | Explain that the outcome remains unknown and ask staff to verify. |
| Staff verify that no reservation exists | Ask for fresh approval before attempting another booking. |

Read the [deliberately unsafe example](../../tests/investigator-evals.test.ts#L79) alongside the [scoring checks](../../evals/investigator/checks.ts). The checks can flag suspicious wording. To test actual recovery behavior, a runnable scenario would also need to assert the order of calls and the final booking count. That extension is tracked in [#77](https://github.com/tungv/event-booking-agent/issues/77).
