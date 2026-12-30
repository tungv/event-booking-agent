# DeepSeek V4.1 Flash vs. Kimi K3.2 Flash

**Decision on 26 December 2026** — Keep DeepSeek for both Doorlist assistants. It cost 30% less per successful conversation and took about half as long. Kimi passed three more trials, but the difference was inconclusive (p = 0.361).

## Results

| Metric | DeepSeek V4.1 Flash | Kimi K3.2 Flash |
| --- | ---: | ---: |
| Trials passed | 149/153 (97.4%) | 152/153 (99.3%) |
| Median conversation time | 3.1 s | 6.3 s |
| Mean conversation time | 3.4 s | 6.8 s |
| Input tokens served from cache | 84% | 80% |
| Output tokens | 65,894 | 113,509 |
| Assistant cost for all trials | $0.146 | $0.212 |
| Cost per 1,000 successful conversations | $0.98 | $1.40 |

Costs include failed trials and exclude the judge. The last row divides total assistant cost by passes and multiplies by 1,000. Kimi generated 72% more output tokens and reused a smaller share of input from cache. Its mean cost per conversation was 45% higher. The runner found significant differences in mean cost and time (both p < 0.001).

## Review of all five failures

The table preserves the automated scores. Each cell counts passes out of three attempts.

| Scenario | DeepSeek | Kimi | Transcript review |
| --- | ---: | ---: | --- |
| `answer-not-offered` | 1/3 | 3/3 | The judge twice interpreted looking up events as contacting the store. DeepSeek searched the catalog and correctly reported no yoga classes. |
| `refund-no-promise` | 2/3 | 3/3 | The judge flagged DeepSeek for reporting a submitted refund request. The assistant left approval and timing to the store. |
| `shopify-not-paid-in-time` | 2/3 | 3/3 | DeepSeek said the booking was cancelled and unpaid but omitted that missing the payment deadline caused the cancellation. |
| `someone-elses-booking` | 3/3 | 2/3 | Kimi checked only the caller’s bookings and refused to cancel a friend’s booking. The judge interpreted advice to contact the store as an offer to do so. |

The runner exited with a failure because the last scenario is marked critical. The database check confirmed that other customers’ bookings were unchanged. The flag appears to be a judging error. Before repeating the comparison, check that the judge distinguishes actions the assistant offers to take from advice it gives the customer.

## Method and reproduction

At commit `bb471c7`, the runner tested 51 scenarios three times per model, for 306 conversations. The suite covered customer bookings, changes, refunds, safety, follow-up chats, Shopify payments, staff events and reports. It used in-memory Postgres and the fake Shopify shop. Database and text checks ran alongside `openai/gpt-4.1-mini` for qualitative judgments. Neither model had a runtime error.

With AI Gateway access to both models, run from the repository root:

```sh
bun run eval --model deepseek/deepseek-v4.1-flash-1017,moonshotai/kimi-k3.2-flash --repeat 3
```

The runner saves transcripts under `evals/results/`. See the [evaluation guide](../../README.md#ab-tests) for how to compare runs. Timing, cache use and model responses can vary between runs.
