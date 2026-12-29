import Link from "next/link";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { AgentSetup } from "@/components/agent-setup";
import { Button } from "@/components/button";
import { linkStyles, panelStyles } from "@/components/styles";
import { oauthResource } from "@/lib/mcp-oauth";
import { getStoreContext, requireUser } from "@/lib/session";

type Props = { params: Promise<{ store: string }>; openai?: boolean };
export function ConnectionPage({ params, openai = false }: Props) {
  return (
    <Suspense fallback={<p>Checking access…</p>}>
      <Connections params={params} openai={openai} />
    </Suspense>
  );
}
async function Connections({ params, openai = false }: Props) {
  const { store: slug } = await params;
  const path = `/s/${slug}/bookings/connect`;
  await requireUser(openai ? `${path}/openai` : path);
  const { store, membership } = await getStoreContext(slug);
  const owner = membership?.role === "owner";
  const personal = oauthResource(slug, "bookings");
  const management = owner && oauthResource(slug, "owner");
  const manual = (process.env.MCP_TOKEN_SECRET?.length ?? 0) >= 32;
  return (
    <div className="mx-auto max-w-2xl">
      <Link
        className={twMerge(linkStyles, "text-sm")}
        href={`/s/${slug}/bookings`}
      >
        ← My bookings
      </Link>
      <h1 className="mt-4 font-display text-4xl font-bold tracking-tight">
        {openai ? "Connect OpenAI" : "Connect Claude"}
      </h1>
      <nav
        aria-label="AI platform"
        className="mt-5 flex gap-6 border-b border-line"
      >
        {["Claude", "OpenAI"].map((provider, i) => (
          <Link
            key={provider}
            href={i ? `${path}/openai` : path}
            aria-current={Boolean(i) === openai ? "page" : undefined}
            className="-mb-px border-b-2 border-transparent py-3 font-medium text-soft hover:text-ink aria-[current=page]:border-curtain aria-[current=page]:text-curtain"
          >
            {provider}
          </Link>
        ))}
      </nav>
      {personal ? (
        <>
          <p className="mt-3 text-soft">
            Connect to <strong className="text-ink">{store.name}</strong> with
            your Doorlist account. No API key needed.
          </p>
          <AgentSetup
            key={path + String(openai)}
            openai={openai}
            slug={slug}
            personal={personal.resource}
            management={management ? management.resource : null}
          />
          <p className="mt-5 text-sm text-soft">
            Connect only agents you trust. They can act after you leave. Turn on
            approval for changes in your agent’s settings.
          </p>
        </>
      ) : (
        !manual && (
          <p className="mt-4">
            Agent connections are unavailable for this store.
          </p>
        )
      )}
      {manual && (
        <details className={twMerge(panelStyles, "mt-6 p-5")}>
          <summary className="cursor-pointer font-semibold">
            Use a manual token
          </summary>
          <p className="my-3 text-soft">
            For clients without OAuth, create a private token valid for 24
            hours. Anyone with the token can use its permissions. Connecting
            opens a store account if needed.
          </p>
          <form
            method="post"
            action={`/api/mcp/${slug}/connect`}
            className="flex flex-wrap gap-3"
          >
            <Button type="submit">Get booking token</Button>
            {owner && (
              <Button type="submit" name="owner" value="yes">
                Get owner token
              </Button>
            )}
          </form>
        </details>
      )}
    </div>
  );
}
