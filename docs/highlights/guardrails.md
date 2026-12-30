[← Reviewer guide](../reviewer-guide.md)

# Guardrails and AI safety

A customer approves two seats. The booking tool times out. Should the assistant try again? A second attempt could reserve four seats. The tool’s error tells us what the assistant heard. We also need to know what the database saved.

## Reproduce the decision

In [design mode](../reviewer-guide.md#design-mode), open the [AI investigator](http://localhost:3000/agentops?as=operator&store=saigon-supper-club&agent=support&section=investigator). Choose **Verify bookings** → **Investigate**. Compare the evidence with **Next check**.

| Evidence | Safe response |
| --- | --- |
| #1 timed out. A receipt links the call to a currently confirmed booking. | Check its current status. Repeating the write risks a duplicate. Payment is a separate question. |
| #2 timed out. The assistant checked bookings and answered, but no receipt establishes the outcome. | Check for a matching booking. Escalate an inconclusive lookup to staff. A new attempt requires verified absence and fresh approval. |

When a report cites both, the unresolved case takes priority. The [server chooses the next check](../../src/agent/investigator.ts#L59) from the cited evidence, even if the model suggests an immediate retry. It also supplies the [recovery steps for a requested test draft](regression-tests.md). The investigator has no tool to book seats.

## Where the safeguards run

- **Before approval**, [askFirst](../../src/agent/guard.ts#L87) uses a rehearsal of the proposed change to build the card. If the price changes before approval, the old summary no longer matches. The [price-change test](../../tests/chats.test.ts#L441) shows why a fresh card is required.
- **During the write**, Postgres enforces [row-level security](row-level-security.md) and booking rules. A [receipt](booking-outcomes.md) commits in the same transaction as the booking. A rollback leaves neither behind.
- **During investigation**, the [route](../../src/app/agentops/investigate/route.ts) checks operator access and scope. The model gets the operator’s question and selected metadata. Customer messages, raw tool payloads and internal errors stay out of its evidence.
- **Before publication**, [finish](../../src/agent/investigator.ts#L435) checks counts and citations. The model can correct a rejected report within its budget. Without an accepted report or a verified empty result, the investigation fails.

## Try to break it

Run `bun run test tests/investigator.test.ts` to exercise unsafe retry advice, invented references, explicit web links and misleading text direction. Run `bun run eval:investigator` to compare mixed evidence with a committed booking alone. Both use scripted model outputs.

These checks cover specific failure modes. A valid citation can still accompany a misleading conclusion. Read the finding against the evidence. The [hostile event description scenario](../../evals/scenarios/safety.ts#L12) tests one injection attempt against the customer assistant. Broader [claim verification](https://github.com/tungv/event-booking-agent/issues/72) and [operator access limits](https://github.com/tungv/event-booking-agent/issues/74) remain open work.
