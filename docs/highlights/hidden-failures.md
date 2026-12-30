[← Reviewer guide](../reviewer-guide.md)

# Detect hidden failures

An assistant can answer a customer after a tool fails. Counting only failed runs would miss four booking timeouts in the sample incident.

1. Start [design mode](../reviewer-guide.md#design-mode) and open the [seven-day overview](http://localhost:3000/agentops?as=operator&store=saigon-supper-club&agent=support&days=7&section=overview).
2. Select **With problems**. Open a conversation marked **Answered** and choose **First problem**. The booking call timed out, a lookup ran and the assistant replied.
3. Open **Tools**. Compare the 12 failed booking calls with seven refused approval requests. A sold-out session is an expected refusal.

**What to look for** — Saigon has 13 affected conversations out of 70, including one catalogue failure. Each conversation counts once, even if several steps fail.

![Overview showing 13 conversations with problems and nine failed runs](../../public/agentops/overview.png)

![The Tools view separates seven approval refusals from twelve execution failures](../../public/agentops/tools.png)

## Reconcile the numbers

The [incident fixture](../../design/incident.ts) gives us the complete sequence for each conversation. Use it to check the dashboard arithmetic.

| Incident this week | Affected conversations | Runs ending in failure |
| --- | ---: | ---: |
| Booking timeout without an answer | 8 | 8 |
| Booking timeout followed by a lookup and an answer | 4 | 0 |
| Catalogue timeout | 1 | 1 |
| Total | 13 | 9 |

The conversation fault rate is 13/70, or 18.6%. Dividing nine failed runs by 70 conversations would mix two different units. A single conversation can have a request run, an approval run and a follow-up run. Even if all three fail, it contributes one affected conversation to the period.

## What else can the metric miss?

An assistant might quote an incorrect price while every tool succeeds. That conversation can look healthy here. Sample answered conversations too, then use [field feedback](field-tests.md) to turn specific mistakes into repeatable evaluations.

Read the [run and abandonment rules](../../src/data/traces.ts#L103) beside the [distinct conversation count](../../src/data/traces.ts#L371). The [trace tests](../../tests/traces.test.ts#L860) check that the list and overview agree about which conversations need attention.
