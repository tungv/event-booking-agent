[← Reviewer guide](../reviewer-guide.md)

# A/B testing

Would a slightly higher pass rate justify twice the response time? Doorlist ran the same 51 scenarios three times per model, for 306 conversations. These were controlled trials with synthetic stores and live models. Customers were never assigned to experiment groups.

| Recorded result | DeepSeek V4.1 Flash | Kimi K3.2 Flash |
| --- | ---: | ---: |
| Passed | 149/153 | 152/153 |
| Median conversation time | 3.1 s | 6.3 s |
| Assistant cost per 1,000 passes | $0.98 | $1.40 |

Doorlist kept DeepSeek. The pass-rate difference was inconclusive (p = 0.361). Review of all five failures also exposed mistakes by the judge. The cost includes unsuccessful trials and excludes judging.

## Compare a change

With Gateway credentials, run `bun run eval --baseline origin/main --only safety --repeat 3` after changing an assistant. This uses the same scenarios and judge for both versions and incurs model charges. Look for individual regressions even when aggregate pass rates look similar.

For the investigator, `bun run eval:ablation` checks three approaches offline. Add `--live` to measure the model. The adaptive approach can choose evidence and correct errors, but also spends more model calls. The experiment cannot isolate planning from extra compute.

## How to read the pass-rate difference

Take one scenario with three runs per model. Suppose A passed twice and B passed three times. To ask how surprising that gap is, pool those six outcomes and randomly reassign them to two groups of three. Keep the dinner-booking trials separate from the refund trials because they differ in difficulty.

The [comparison code](../../evals/compare.ts#L48) repeats this shuffle within every scenario 10,000 times, comparing the absolute overall gap with the observed gap. Under the assumption that model labels are interchangeable within each scenario, a gap at least this large appeared in about 36% of shuffles. That result leaves the quality difference unresolved. It gives no probability that the two models are equally good.

## What would change the decision?

Check the [recorded failure review](../evaluations/2026-12-26-deepseek-vs-kimi.md) before choosing a model. A critical case triggered a failure even though the database showed the other customer’s booking was untouched. The judge appears to have confused advice to contact staff with an offer to contact them.

The runner also flags cases where A always passes and B always fails across at least three completed trials per side. That catches concentrated regressions that an average can hide. The [investigator experiment](../evaluations/agentops-ablation.md) asks a separate question about tool selection.
