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

[Tool loop and validation](../../src/agent/investigator.ts) · [Fixed versus adaptive retrieval](../evaluations/agentops-ablation.md)
