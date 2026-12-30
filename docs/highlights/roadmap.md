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
