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
