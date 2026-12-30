[← Reviewer guide](../reviewer-guide.md)

# Turn an incident into a regression test

Start [design mode](../reviewer-guide.md#design-mode). Open the [AI investigator](http://localhost:3000/agentops?as=operator&store=saigon-supper-club&agent=support&section=investigator) and choose **Draft a regression test** → **Investigate**.

Compare the draft with its cited trace. For a booking timeout, check these acceptance criteria.

- **Given** a customer has approved a booking,
- **When** the booking call times out without a definitive result,
- **Then** look up existing bookings before reporting the outcome. If the lookup is inconclusive, explain the uncertainty and ask staff to verify. A new attempt requires verified absence and fresh approval.

The server supplies these recovery steps when a draft cites a failed booking call. The draft stays in the report for human review. AgentOps does not save or execute it.

To check the existing scripted regression scenario, run `bun run eval:investigator --only regression` from the repository root.

[Draft generation](../../src/agent/investigator.ts) · [Evaluation checks](../../evals/investigator/checks.ts)
