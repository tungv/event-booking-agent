[← Reviewer guide](../reviewer-guide.md)

# Verify booking outcomes

A timeout can happen after a reservation has been saved. Retrying immediately could book the same seats twice.

Start [design mode](../reviewer-guide.md#design-mode). Open the [AI investigator](http://localhost:3000/agentops?as=operator&store=saigon-supper-club&agent=support&section=investigator), choose **Verify bookings** → **Investigate**, then open the first two citations.

| Scripted example | What the trace shows | What the database verifies |
| --- | --- | --- |
| #1 | The booking tool timed out and the run failed. | The booking was created and is currently confirmed. |
| #2 | The tool timed out, a lookup succeeded and the assistant replied. | The outcome remains unknown. Ask staff to check before retrying. |

![A failed tool call in the second run has a verified booking with confirmed status](../../public/agentops/trace.png)

A receipt links the exact tool execution to each booking in the same transaction. An operator-only query checks the store and account and returns current statuses. Older calls may have no receipt. A missing receipt cannot prove absence, and a confirmed reservation cannot prove payment.

## Reconstruct the order of events

Suppose the customer approves two dates together. The server assigns an execution ID before calling the booking tool. The transaction inserts both bookings and a receipt for each. The database commits, but the caller times out before receiving a response. The trace can now report a failure alongside two committed bookings.

Later, staff cancel one date. Reopening the trace shows the current statuses of both records. That tells the operator the original write succeeded and one reservation is now cancelled. It cannot identify which later action caused the cancellation.

Matching by customer and timestamp would be ambiguous if the same customer made several requests close together. An exact execution ID avoids guessing. The trade-off is that older calls without receipts remain unresolved.

## Follow the evidence

- [Trace creation](../../src/agent/trace.ts) assigns the step ID. The [booking tool](../../src/agent/support-agent.ts) passes it into the transaction.
- The [receipt migration](../../drizzle/0035_booking_outcomes.sql) records each insert and restricts lookup to the matching store, account and execution.
- The [authorization test](../../tests/authorization.test.ts#L398) covers a rolled-back rehearsal, another account, two dates and a later cancellation.

A receipt answers a read-only question. Preventing duplicate writes on a new attempt is a separate problem. See the [recovery rules](regression-tests.md).
