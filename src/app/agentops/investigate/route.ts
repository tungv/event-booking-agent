import { z } from "zod";
import { type InvestigationEvent, investigate } from "@/agent/investigator";
import { operatorStores } from "@/data/traces";
import { requireOperator } from "@/lib/session";
import { agentNames } from "@/lib/validation";

export async function POST(request: Request) {
  if (
    request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    return new Response(null, { status: 403 });
  const input = await request.json().catch(() => null);
  const operator = await requireOperator();
  const parsed = z
    .object({
      question: z.string().trim().min(1).max(500),
      store: z.string().min(1).optional(),
      agent: z.enum(agentNames).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return new Response(null, { status: 400 });
  const { question, store, agent } = parsed.data;
  const selected = store
    ? (await operatorStores(operator)).find((s) => s.slug === store)
    : undefined;
  if (store && !selected) return new Response(null, { status: 400 });
  const tenant = { ...operator, storeId: selected?.id ?? null };
  console.info("agentops.investigate", {
    operator: operator.userId,
    storeId: tenant.storeId,
    agent,
  });
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, request.signal]);
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      function send(event: InvestigationEvent) {
        if (!signal.aborted)
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      }
      try {
        const report = await investigate(
          tenant,
          agent,
          question,
          undefined,
          (step) => send({ step }),
          signal,
        );
        send({ report });
      } catch {
        send({ failed: true });
      } finally {
        if (!abort.signal.aborted) controller.close();
      }
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "private, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
