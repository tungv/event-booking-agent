[← Reviewer guide](../reviewer-guide.md)

# A/B testing

Would a slightly higher pass rate justify twice the response time? Doorlist ran the same 51 scenarios three times per model, for 306 conversations. These were controlled trials with synthetic stores and live models. Customers were never assigned to experiment groups.

| Recorded result | DeepSeek V4.1 Flash | Kimi K3.2 Flash |
| --- | ---: | ---: |
| Passed | 149/153 | 152/153 |
| Median conversation time | 3.1 s | 6.3 s |
| Assistant cost per 1,000 passes | $0.98 | $1.40 |

The team kept DeepSeek. The pass-rate difference was inconclusive (p = 0.361). Review of all five failures also exposed mistakes by the judge. The cost includes unsuccessful trials and excludes judging.

## Compare a change

With Gateway credentials, run `bun run eval --baseline origin/main --only safety --repeat 3` after changing an assistant. This uses the same scenarios and judge for both versions and incurs model charges. Look for individual regressions even when aggregate pass rates look similar.

For the investigator, `bun run eval:ablation` checks three approaches offline. Add `--live` to measure the model. The adaptive approach can choose evidence and correct errors, but also spends more model calls. The experiment cannot isolate planning from extra compute.

[Recorded comparison](../evaluations/2026-12-26-deepseek-vs-kimi.md) · [Comparison logic](../../evals/compare.ts) · [Investigator experiment](../evaluations/agentops-ablation.md)
