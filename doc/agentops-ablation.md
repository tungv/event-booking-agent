# Does choosing the next tool help?

Run the same seven AgentOps questions on the same 280 synthetic conversations. Each case uses a fresh conversation with the same store and assistant scope across arms. The runner creates a local in-memory database and replaces the database URL. It does not read production traces.

```sh
bun run eval:ablation
bun run eval:ablation --live --only recovery
bun run eval:ablation --live --repeat 3
```

The first command checks the harness with scripted answers. Only live runs measure model behavior. Live runs require AI Gateway credentials and incur charges for both generation and a separate judge. The default is one round. Each round rotates the starting arm to reduce ordering bias. Three rounds balance the ordering for each case. Use the same AGENT_MODEL across a comparison.

## What changes

| Arm | Information and decisions |
| --- | --- |
| single | One model call sees the question and seven-day dashboard counts. No tools or trace samples. |
| fixed | A controller compares weeks, ranks tools by failure count, scans all outcomes and inspects the three newest candidates. One model call submits the report. Empty scans end early. |
| adaptive | The production investigator selects its own tools and samples within the existing step budget. It can respond to rejected reports. |

The fixed controller supplies tool calls through the AI SDK middleware. Both tool-enabled arms execute the actual scoped investigator tools and share the server's evidence and booking safety checks. The fixed plan assumes at least three candidates in each nonempty fixture. No model receives the case rubric or reference answer in live mode.

The single arm measures the limits of aggregate information. The fixed and adaptive arms are the more informative comparison for tool choice. Additional inference, opportunities to correct a report and different evidence are all part of the adaptive policy. This experiment does not isolate planning from extra compute, or prove that every fixed workflow would lose.

## Reading the results

The command prints a comparison and writes a timestamped JSON file under `evals/results/`. Inspect each run's progress, answer, evidence, validation errors and verdict. Compare the same case and round across all three arms.

- **answersPassed** counts judge approvals. Check **judged** and **completed** against **runs**. A correct statement of uncertainty can still leave a question unanswered.
- **verifiedPasses** additionally requires the expected totals, scoped inspected evidence and other case checks. It is unavailable for the single arm. Missing evidence is a real failure even if prose sounds convincing.
- **recoveryAnswers** measures identifying the recovery sequence in recorded traces. **rejectedRuns** and **corrected** measure submissions with a rejected step and subsequent success. No live bookings are made.
- **toolCalls** includes finish. **repeated** counts calls with an identical tool and purpose, a prompt for manual review rather than a determination that the call was wasted.
- **medianMs** includes failed attempts and excludes the judge. Model calls and token totals exclude the judge and controller-supplied steps. Set EVAL_INPUT_USD_PER_MILLION and EVAL_OUTPUT_USD_PER_MILLION to estimate model cost from flat token rates. Missing rates or incomplete usage leave the estimate blank. Pricing tiers, retries and caching may affect actual invoices.

The command exits nonzero on infrastructure failures, blocked data, unavailable judging or broken controls. Expected differences in task success are reported as data. The regular `bun run eval:investigator` remains the pass/fail regression check. Before drawing conclusions, inspect failures, repeat trials and try unseen incidents.

## First live run

One round on the seven synthetic cases used DeepSeek V4.1 Flash 1017 and GPT-4.1 mini as judge. The single call received three judge approvals, with no trace access. The fixed plan received five judge approvals, but only two also passed evidence checks. Two submissions failed citation validation. The adaptive investigator passed both checks on six cases and corrected three rejected submissions. It used 28 model calls versus six for fixed and seven for single. The empty scan ended the fixed plan without inference.

The adaptive abandonment trial stopped with an execution error after four completed tools. A separate rerun passed. Keep the original failure in the denominator. The single-call verdict also changed on rerun. These results are exploratory and illustrate why a judge alone is insufficient.

For a demo, inspect the incident timeline. The adaptive investigator compared periods, ranked tools, scanned, inspected twice, submitted an invalid citation set and corrected it. In the empty scope it stopped after ranking tools and scanning.
