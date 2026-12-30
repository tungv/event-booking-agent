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

[Receipt and access checks](../../drizzle/0035_booking_outcomes.sql) · [Authorization tests](../../tests/authorization.test.ts)
