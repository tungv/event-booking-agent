[← Reviewer guide](../reviewer-guide.md)

# Eval harness and lab tests

A convincing reply can hide an extra reservation. The harness gives each trial its own store, scripts a customer or staff member, answers approval cards and inspects the resulting records.

| Check | Example failure it catches |
| --- | --- |
| Database assertions | The assistant made two bookings when asked for one. |
| Text checks | The reply omitted a required price. |
| Model judge in live runs | The assistant promised a refund it could only request. |

## Run locally

From the repository root, run these offline checks after [setup](../reviewer-guide.md#local-setup).

```sh
bun run test tests/evals.test.ts
bun run eval:investigator
```

The first command checks the grading rules with scripted successes and mistakes. The second runs eight investigator scenarios plus controls for access, correction and isolation of private content. Scripted runs test the harness. They cannot measure a live model’s accuracy.

With AI Gateway credentials, `bun run eval --only staff-host-workflow --repeat 3` exercises the live staff assistant and judge. Model usage can incur charges. Review transcripts under `evals/results/` and distinguish an unavailable provider from an incorrect answer. The harness calls agents directly, so test the chat UI separately.

[Trial runner](../../evals/harness.ts) · [Checks](../../evals/checks.ts) · [Judge rubrics](../../evals/rubrics.yaml)
