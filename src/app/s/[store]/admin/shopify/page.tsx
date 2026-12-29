import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { ConfirmForm } from "@/components/confirm-form";
import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { Blocks } from "@/components/skeleton";
import { panelStyles } from "@/components/styles";
import { getSetup } from "@/data/shopify";
import { requestOrigin } from "@/lib/origin";
import { requireOwner } from "@/lib/session";
import { callbackPath, shopifyScopes } from "@/shopify/config";
import { connectShopifyAction, disconnectShopifyAction } from "./actions";

type Props = PageProps<"/s/[store]/admin/shopify">;

export default function ShopifyPage(props: Props) {
  return (
    <>
      <h1 className="font-display text-3xl font-bold tracking-tight">
        Shopify
      </h1>
      <p className="mt-2 max-w-prose text-soft">
        Take payments through your Shopify shop. Link an event to a product
        variant, and Shopify sets its price, discounts and checkout. Only owners
        see this.
      </p>
      <div className="mt-6 grid max-w-xl gap-4">
        <Suspense fallback={<Blocks count={1} height="h-40" />}>
          <Shopify {...props} />
        </Suspense>
      </div>
    </>
  );
}

// Only what's listed here is shown, whatever the address says.
function problemText(problem: unknown, currency: unknown, ours: string) {
  switch (problem) {
    case "currency":
      return `That shop sells in ${
        typeof currency === "string" && /^[A-Z]{3}$/.test(currency)
          ? currency
          : "another currency"
      }, and this store in ${ours}. They have to be the same, so it isn't connected.`;
    case "taken":
      return "Another store is already connected to that shop.";
    case "secret":
      return "Shopify's answer doesn't fit the client secret you entered. Copy it again from the app, and connect.";
    case "scopes":
      return "The app wasn't given all the access it needs, so it isn't connected. Check its scopes.";
    case "failed":
      return "Shopify didn't let us connect. Check the client ID and secret, and try again.";
    case "busy":
      return "Bookings are being paid for in the shop you had, so it’s still connected. Try again in a few minutes.";
    case "webhooks":
      return "Connected, but Shopify wouldn't promise to report payments. Connect again to retry.";
    default:
      return null;
  }
}

async function Shopify({ params, searchParams }: Props) {
  const { store: slug } = await params;
  const query = await searchParams;
  const { store, tenant } = await requireOwner(slug);
  const { connection, app, changing } = await getSetup(tenant);
  const active = connection?.status === "active";
  const problem = problemText(query.problem, query.currency, store.currency);
  const form = (
    <ConnectForm
      slug={slug}
      currency={store.currency}
      shopDomain={app?.shopDomain ?? connection?.shopDomain}
      clientId={app?.clientId}
      callback={`${await requestOrigin()}${callbackPath}`}
    />
  );
  return (
    <>
      {problem && (
        <p role="alert" className={twMerge(panelStyles, "p-5 font-medium")}>
          {problem}
        </p>
      )}
      {connection ? (
        <section className={twMerge(panelStyles, "grid gap-4 p-5")}>
          <h2 className="font-display text-lg font-semibold">
            {active ? "Connected" : "Connection lost"}
          </h2>
          <p className="text-soft">
            {active
              ? `Payments go to ${connection.shopDomain}.`
              : `Shopify no longer lets us into ${connection.shopDomain}. Connect it again.`}
          </p>
          {active && changing && (
            <p className="text-soft">
              You entered another app for {app?.shopDomain}, but it hasn’t been
              approved in Shopify. Until then, nothing changes.
            </p>
          )}
          <div>
            <ConfirmForm
              action={disconnectShopifyAction.bind(null, slug)}
              trigger="Disconnect"
              title={`Disconnect ${connection.shopDomain}?`}
              description="Linked events are unlinked, and go back to their Doorlist price. Bookings that are waiting to be paid lose their checkout, and refunds of Shopify payments have to be made in Shopify. The app’s client secret is deleted here too."
              confirm="Disconnect"
            />
          </div>
        </section>
      ) : (
        app && (
          <section className={twMerge(panelStyles, "grid gap-4 p-5")}>
            <h2 className="font-display text-lg font-semibold">
              Not connected yet
            </h2>
            <p className="text-soft">
              The app for {app.shopDomain} is saved, but it hasn’t been approved
              in Shopify. Connect to finish.
            </p>
            <div>
              <ConfirmForm
                action={disconnectShopifyAction.bind(null, slug)}
                trigger="Remove app"
                title="Remove this app?"
                description="Its client ID and client secret are deleted here. In Shopify, nothing changes."
                confirm="Remove app"
              />
            </div>
          </section>
        )
      )}
      {active ? (
        <details className={panelStyles} open={!!problem || changing}>
          <summary className="px-5 py-4 font-medium">
            Connect again, or use another shop or app
          </summary>
          <div className="grid gap-4 border-t border-line p-5">
            <p className="text-sm text-soft">
              The shop stays connected as it is until you approve the app in
              Shopify. If it’s another shop or app, bookings that are waiting to
              be paid then lose their checkout. Another shop also unlinks your
              events.
            </p>
            {form}
          </div>
        </details>
      ) : (
        <section className={twMerge(panelStyles, "grid gap-4 p-5")}>
          <h2 className="font-display text-lg font-semibold">Connect a shop</h2>
          {form}
        </section>
      )}
    </>
  );
}

/** What's saved of the app, except its secret: that never leaves the server. */
function ConnectForm({
  slug,
  currency,
  shopDomain,
  clientId,
  callback,
}: {
  slug: string;
  currency: string;
  shopDomain?: string;
  clientId?: string;
  callback: string;
}) {
  return (
    <>
      <p className="text-soft">
        Your shop needs an app of its own, which lets Doorlist in. You make it
        once.
      </p>
      <ol className="grid list-decimal gap-2 pl-5 text-sm">
        <li>
          In Shopify’s Dev Dashboard, create an app for your shop, with custom
          distribution. It isn’t embedded in the Shopify admin.
        </li>
        <li>
          Add this redirect URL:
          <code className="block font-mono break-all">{callback}</code>
        </li>
        <li>
          Give it these scopes:
          <code className="block font-mono break-words">
            {shopifyScopes.join(", ")}
          </code>
        </li>
        <li>
          Copy its client ID and client secret to here, and approve the app when
          Shopify asks.
        </li>
      </ol>
      <ActionForm
        action={connectShopifyAction.bind(null, slug)}
        className="grid gap-4"
      >
        <TextField
          name="shop"
          label="Shop address"
          hint={`The shop has to sell in ${currency}, like this store.`}
          placeholder="your-shop.myshopify.com"
          defaultValue={shopDomain}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          required
        />
        <TextField
          name="clientId"
          label="Client ID"
          defaultValue={clientId}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          required
        />
        <TextField
          name="clientSecret"
          type="password"
          label="Client secret"
          hint={
            clientId
              ? "One is saved. Leave this empty to keep it."
              : "Nobody can read it here once it’s saved, not even you."
          }
          // Or a browser would offer to save it, or fill in someone's password.
          autoComplete="new-password"
          required={!clientId}
        />
        <SubmitButton className="justify-self-start" pending="Connecting…">
          Connect
        </SubmitButton>
      </ActionForm>
    </>
  );
}
