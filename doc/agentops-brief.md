# AgentOps Investigator

Did the booking go through, or did the assistant just reply?

## Who needs this

When a booking assistant starts failing, the on-call engineer needs to decide which store is affected, what changed and whether a customer might already have a reservation. A reply count hides tool failures. A refusal count mixes legitimate sold-out responses with incidents. Reading conversations one by one slows triage and exposes private messages.

## A failure hidden behind a reply

In a synthetic incident, Saigon Supper Club went from 1 to 13 conversations with faults out of 70 each week. Harbour Clay Studio stayed at 1 in 70. All 12 additional faults were booking timeouts. Four of those runs still produced a reply after checking existing bookings. Retrying blindly could book the same seats twice.

## How an operator investigates

Compare weeks. In Doorlist’s system-wide back office, an operator selects a store and asks what changed. The investigator plans its checks and queries both weeks. The database counts every conversation so a few unusual traces cannot skew the rate.

Inspect the evidence. The agent ranks failing tools and opens relevant traces. A live timeline shows why it chose each check and what came back. The server checks reported totals and trace references and sends discrepancies back for correction. The operator can open each citation to challenge the conclusion.

Prevent a repeat. The operator can request a regression test draft. After a timeout, the draft requires checking for an existing reservation, stating uncertainty if the lookup is inconclusive and getting fresh approval before rebooking. The investigator has read-only access.

## How we’ll measure success

Pilot target. Cut median time to a correct, trace-backed diagnosis by 50% without reducing accuracy. Give engineers matched incidents with and without the investigator, rotate the order and score diagnoses against known faults.

Prototype evidence. In one live run per synthetic scenario, all 7 passed, all 17 citations referred to inspected traces in scope and median response time was 9 seconds. The pilot still needs to establish whether engineers resolve incidents faster.

## Assumptions and limits

We assume reliable tool outcomes, timestamps and release tags. The model sees the operator’s question and trace metadata. Chat bodies stay private. A release coinciding with failures is a lead. Engineers must verify the cause and any ambiguous booking outcome.
