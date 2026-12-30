[← Reviewer guide](../reviewer-guide.md) · [GitHub roadmap #71](https://github.com/tungv/event-booking-agent/issues/71)

# Limitations and future expansion

A booking tool times out. The investigator finds a receipt, but the booking is now cancelled. The receipt proves the original write committed. Which action cancelled it, and did the assistant describe the outcome correctly? Those questions still need investigation.

The improvements below are proposals. Each linked issue includes acceptance criteria.

## Make the evidence more useful

| Current limitation | Proposed next step |
| --- | --- |
| The server checks report totals and citation IDs. A valid citation can still support the wrong conclusion. | [Check claims against evidence #72](https://github.com/tungv/event-booking-agent/issues/72). Require a baseline for trends and a matching receipt for a verified write. |
| Creation receipts cannot attribute a later edit or cancellation to a particular attempt. | [Verify changes and cancellations #73](https://github.com/tungv/event-booking-agent/issues/73). Show the action that committed separately from the booking’s current status. |
| Comparing stores requires repeating an investigation. | [Compare stores in one report #75](https://github.com/tungv/event-booking-agent/issues/75). Use matching time windows and show the number of conversations behind each rate. |
| Operators must translate a regression draft into a runnable test by hand. | [Export reviewed scenarios #77](https://github.com/tungv/event-booking-agent/issues/77). Check that a safe reference passes and an automatic retry fails. |

## Before wider rollout

- **Privacy.** Platform operators can inspect masked traces across stores. Chat cleanup leaves traces in place. [Restrict access and define retention #74](https://github.com/tungv/event-booking-agent/issues/74) before expanding access.
- **Scale.** The agent has a tool budget, but we have yet to measure how concurrent investigations affect booking latency. [Load-test both workloads #76](https://github.com/tungv/event-booking-agent/issues/76) before choosing a new storage architecture.
- **Operator value.** Passing synthetic evaluations does not tell us how quickly people reach the right decision. [Run a matched incident pilot #78](https://github.com/tungv/event-booking-agent/issues/78) to compare the dashboard alone, the investigator and, for engineers, Claude with MCP.

The [product brief](../product/agentops-brief.md) proposes cutting median time to a correct diagnosis by 50% while maintaining accuracy. That target remains unverified. The pilot should count timeouts and unsafe recommendations too.

## Which change should come first?

Consider two possible improvements. An operator could get a faster comparison across stores, or a stronger check that the report’s conclusion follows from a citation. A fast report that incorrectly recommends a second booking puts the customer at risk. That makes evidence checks and access restrictions the first priorities for a wider pilot.

The next investment depends on where operators spend time. During the pilot, record when they leave a report to inspect raw traces, switch stores or verify a booking. Ask what evidence they needed at that point.

| Observation to test | Decision it would inform |
| --- | --- |
| Operators repeatedly open several stores to answer the same question. | Prototype a scoped comparison and measure how many manual checks it replaces. |
| Engineers diagnose incidents just as accurately and quickly with their existing tools. | Prioritize shared verification functions that both the UI and MCP can use. |
| Investigations slow down customer bookings. | Profile the shared queries under load before choosing precomputed summaries or separate storage. |

These are decision criteria for future work. The [retrieval experiment](../evaluations/agentops-ablation.md) compares model strategies. The [field study](field-tests.md) would evaluate the people using them. A better model score alone cannot establish that the product saves time.
