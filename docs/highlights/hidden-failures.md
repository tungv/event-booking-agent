[← Reviewer guide](../reviewer-guide.md)

# Detect hidden failures

An assistant can answer a customer after a tool fails. Counting only failed runs would miss four booking timeouts in the sample incident.

1. Start [design mode](../reviewer-guide.md#design-mode) and open the [seven-day overview](http://localhost:3000/agentops?as=operator&store=saigon-supper-club&agent=support&days=7&section=overview).
2. Select **With problems**. Open the conversation marked **Answered** and choose **First problem**. The booking call timed out, a lookup ran and the assistant replied.
3. Open **Tools**. Compare the 12 failed booking calls with seven refused approval requests. A sold-out session is an expected refusal.

**What to look for** — Saigon has 13 affected conversations out of 70, including one catalogue failure. Each conversation counts once, even if several steps fail.

![Overview showing 13 conversations with problems and nine failed runs](../../public/agentops/overview.png)

![The Tools view separates seven approval refusals from twelve execution failures](../../public/agentops/tools.png)

[How the database counts faults](../../src/data/traces.ts) · [Synthetic incident](../../design/incident.ts)
