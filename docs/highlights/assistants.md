[← Reviewer guide](../reviewer-guide.md)

# Customer and staff assistants

A customer can ask for two seats. A staff member can ask for a repeating workshop. Both assistants use tools, but their available actions follow the signed-in person’s role.

## Try the approval flow

1. In [design mode](../reviewer-guide.md#design-mode), open [Saigon Supper Club as a customer](http://localhost:3000/s/saigon-supper-club?as=customer). Choose **Ask for help** and enter “Book one seat.”
2. Check the date and quantity on the confirmation card. Decline it and check [My bookings](http://localhost:3000/s/saigon-supper-club/bookings). The preview should leave no new reservation.
3. Ask again and approve. Compare the booking record with the assistant’s reply.

![The assistant asks for confirmation of one seat and displays the session date and total](../images/approval.png)

The scripted preview always proposes one seat for the first available session. The confirmation and database checks still run. Doorlist rehearses a proposed booking in a transaction that rolls back. On approval, it checks availability again because someone else may have taken the seats.

The [staff assistant](../../src/agent/event-agent.ts) can also inspect a schedule, create a draft and reschedule a session. The [staff workflow scenarios](../../evals/scenarios/staff.ts) check those actions across several turns.

[Customer tools](../../src/agent/support-agent.ts) · [Approval guard](../../src/agent/guard.ts) · [Booking transaction](../../src/data/bookings.ts)
