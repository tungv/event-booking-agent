import Link from "next/link";
import { Suspense } from "react";
import { CopyEndpoint } from "@/components/copy-endpoint";
import { oauthResource } from "@/lib/mcp-oauth";
import { getStoreContext, requireUser } from "@/lib/session";

export const metadata = { title: "Connect your AI agent" };
type Props = PageProps<"/s/[store]/bookings/connect">;

export default function ConnectPage({ params }: Props) {
  return (
    <Suspense fallback={<p>Checking access…</p>}>
      <Connections params={params} />
    </Suspense>
  );
}

async function Connections({ params }: Pick<Props, "params">) {
  const { store: slug } = await params;
  await requireUser(`/s/${slug}/bookings/connect`);
  const { store, membership } = await getStoreContext(slug);
  const owner = membership?.role === "owner";
  const personal = oauthResource(slug, "bookings");
  const management = owner && oauthResource(slug, "owner");
  const manual = (process.env.MCP_TOKEN_SECRET?.length ?? 0) >= 32;
  return (
    <div className="mx-auto max-w-2xl">
      <Link className="link text-sm" href={`/s/${slug}/bookings`}>
        ← My bookings
      </Link>
      <h1 className="mt-4 font-display text-4xl font-bold tracking-tight">
        Connect your AI agent
      </h1>
      {personal ? (
        <>
          <p className="mt-3 text-soft">
            In your agent’s settings, add a remote MCP server using Streamable
            HTTP. Paste a URL below, then sign in to Doorlist and review access
            for <strong className="text-ink">{store.name}</strong>.
          </p>
          <section className="panel mt-7 p-5 sm:p-6">
            <h2 className="font-display text-xl font-semibold">
              Personal bookings
            </h2>
            <p className="mt-2 text-soft">
              Check availability, view your reservations, book or change seats,
              cancel bookings and request refunds. You complete checkout
              yourself.
            </p>
            <CopyEndpoint
              url={personal.resource}
              label="personal bookings URL"
            />
          </section>
          {management && (
            <section
              id="owner"
              className="panel mt-4 scroll-mt-5 p-5 target:border-curtain sm:p-6"
            >
              <h2 className="font-display text-xl font-semibold">
                Owner access
              </h2>
              <p className="mt-2 text-soft">
                Includes personal bookings, plus viewing drafts, creating and
                publishing events, and adding sessions.
              </p>
              <p className="mt-3 font-medium text-curtain-deep">
                Your agent can also cancel entire events and affected
                reservations.
              </p>
              <CopyEndpoint url={management.resource} label="owner URL" />
              <Link
                className="link mt-4 inline-block text-sm"
                href={`/s/${slug}/admin`}
              >
                Back to overview
              </Link>
            </section>
          )}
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
        <details className="panel mt-6 p-5">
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
            <button type="submit" className="btn">
              Get booking token
            </button>
            {owner && (
              <button type="submit" className="btn" name="owner" value="yes">
                Get owner token
              </button>
            )}
          </form>
        </details>
      )}
    </div>
  );
}
