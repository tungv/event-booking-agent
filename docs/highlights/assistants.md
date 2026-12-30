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

## What happens if the price changes?

Imagine a customer opens a confirmation card at lunch and approves it that evening. In between, the organizer raises the price. The session ID and seat count still match the request. Checking those fields alone would let the assistant act on terms the customer never saw.

Doorlist builds the card summary from the proposed operation. When the customer approves, the guard recomputes that summary. A difference causes the guard to deny the stale action and tell the model to request fresh approval. This costs another check, but the customer gets to decide whether the new terms are acceptable.

There are two separate questions here. The card establishes what the person authorized. The [booking transaction](../../src/data/bookings.ts) decides whether the request can still be fulfilled.

## Follow the code

1. Find `bookSeats` in the [customer assistant](../../src/agent/support-agent.ts). Compare its execution path with the rehearsal near the approval logic.
2. Read [`askFirst`](../../src/agent/guard.ts#L74) and look for `CARD_OUTDATED`. Which value comes from the saved card?
3. Compare the [changed-price and unchanged-price tests](../../tests/chats.test.ts#L440). Then see how [chat state](state-management.md) handles two windows showing the same card.
