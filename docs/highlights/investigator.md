[← Reviewer guide](../reviewer-guide.md)

# Follow an investigation

In [design mode](../reviewer-guide.md#design-mode), open the [AI investigator](http://localhost:3000/agentops?as=operator&store=saigon-supper-club&agent=support&section=investigator). Choose **Compare weeks** → **Investigate**.

1. Read the purpose and result of each check. The agent can compare periods, rank tools, search for conversations and inspect selected traces.
2. Compare the full-window counts. Saigon rose from 1/70 to 13/70. Switch to Harbour Clay Studio and repeat. It stayed at 1/70.
3. Open a citation. A release shared by several examples gives you a lead to investigate. It cannot prove what caused the spike.

The default demo scripts tool choices against real queries. Use the guide’s **Live AI** option to see the model choose its own path.

![The Verify bookings example shows the investigation timeline, validation and linked evidence](../../public/agentops/investigator.png)

## How correction works

Run `bun run eval:investigator --only incident` from the repository root. Look for **correction** in the scripted controls. One control submits an uninspected citation, #99. The server rejects it and accepts the corrected submission. The server also checks structured counts. Review the written interpretation yourself.

## How the next check is chosen

The operator supplies the question and scope. After each tool result, the model decides what evidence it still needs. The server controls the available operations and the store and assistant they can inspect.

| Question | A useful first check | What changes the next step? |
| --- | --- | --- |
| Did faults increase? | Compare adjacent periods. | If volume changed, compare rates. If the baseline is empty, a rate increase cannot be established. |
| Which tool failed? | Rank tools by failures. | Scan for the leading tool, then inspect examples to see what followed. |
| Where did users stop? | Scan abandoned conversations. | Inspect the last recorded action. An unanswered approval reveals no motive. |

A narrow scan can return no matches even when the full window has faults. The investigator can broaden the search without renumbering candidates already found. The model gets at most nine steps and twelve tool calls. If it exhausts the budget without a verified result, the operator sees a failure rather than an unchecked report.

## Read one investigation end to end

1. The [route handler](../../src/app/agentops/investigate/route.ts) validates scope and streams each check’s purpose and result.
2. In the [tool loop](../../src/agent/investigator.ts), follow `scan`, `inspect` and `finish`. A candidate becomes eligible for citation only after inspection.
3. The [fixed versus adaptive experiment](../evaluations/agentops-ablation.md) shows the cost of giving the model additional decisions. Compare verified answers and total model calls together.
