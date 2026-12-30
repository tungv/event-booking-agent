[← Reviewer guide](../reviewer-guide.md)

# State management

What should survive a refresh? What should change immediately? Doorlist answers those questions separately for each interaction.

| State | Where it lives | What to try |
| --- | --- | --- |
| Search, filters, sort and page | [URL parameters](../../src/components/staff-grid.tsx) | Change a filter, then use Back to restore the previous view. |
| Pending sort | [React transition and optimistic state](../../src/components/staff-grid.tsx) | Watch the sort arrow change while the server prepares rows. |
| Form feedback | [Action state and form context](../../src/components/form.tsx) | Submit a form and inspect validation feedback or a success toast. |
| Active chat and history panel | [Reducer context](../../src/components/chat-navigation.ts) | Open history and return to the active chat without resetting it. |
| Conversation history | [Server-side messages](../../src/data/chats.ts) | Reopen a saved chat. The server reconstructs earlier turns from stored messages. |
| Seats and booking status | [Postgres transactions](../../src/data/bookings.ts) | Approve a booking and check the saved result in My bookings. |

**A useful edge case.** Retrying a failed history load should keep the current conversation mounted. Starting a new chat should open an empty conversation. The [navigation tests](../../tests/chat-navigation.test.ts) exercise both transitions.

## Two tabs, one approval

Open a chat with a pending card in two windows. Confirm in the first, then try to answer the same card in the second. The second tab may still show the old control because the two windows do not continuously synchronize their UI.

The browser sends the latest answer. The server checks it against saved conversation state. [`inChat`](../../src/data/chats.ts#L89) obtains a transaction-scoped advisory lock for that conversation before reading or updating messages. A competing update must wait for the same lock. This protects the decision even when both tabs render a clickable button.

The [two-window tests](../../tests/chats.test.ts#L311) cover stale and simultaneous answers. Compare those with the [connection-loss cases](../../tests/chats.test.ts#L479). An interrupted reply may follow an approved action that already completed. Reopening the chat must not repeat the write.

## What can be optimistic?

A sort arrow can anticipate the next order because changing it has no business effect. A confirmed seat changes what other customers can buy. Wait for the stored outcome before reporting success. If the tool timed out, use [booking verification](booking-outcomes.md) to distinguish a recorded write from an unresolved attempt.
