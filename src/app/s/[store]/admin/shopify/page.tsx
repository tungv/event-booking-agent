import { Suspense } from "react";
import { ConfirmForm } from "@/components/confirm-form";
import { Blocks } from "@/components/skeleton";
import { getConnection } from "@/data/shopify";
import { requireOwner } from "@/lib/session";
import { shopifyCredentials } from "@/shopify/config";
import { disconnectShopifyAction } from "./actions";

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
    case "shop":
      return "That isn't a shop's address. It ends in .myshopify.com.";
    case "currency":
      return `That shop sells in ${
        typeof currency === "string" && /^[A-Z]{3}$/.test(currency)
          ? currency
          : "another currency"
      }, and this store in ${ours}. They have to be the same, so it isn't connected.`;
    case "taken":
      return "Another store is already connected to that shop.";
    case "scopes":
      return "The app wasn't given all the access it needs, so it isn't connected.";
    case "failed":
      return "Shopify didn't let us connect. Try again.";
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
  const connection = await getConnection(tenant);
  const active = connection?.status === "active";
  const problem = problemText(query.problem, query.currency, store.currency);
  return (
    <>
      {problem && (
        <p role="alert" className="panel p-5 font-medium">
          {problem}
        </p>
      )}
      {connection && (
        <section className="panel grid gap-4 p-5">
          <h2 className="font-display text-lg font-semibold">
            {active ? "Connected" : "Connection lost"}
          </h2>
          <p className="text-soft">
            {active
              ? `Payments go to ${connection.shopDomain}.`
              : `Shopify no longer lets us into ${connection.shopDomain}. Connect it again.`}
          </p>
          <div>
            <ConfirmForm
              action={disconnectShopifyAction.bind(null, slug)}
              trigger="Disconnect"
              title={`Disconnect ${connection.shopDomain}?`}
              description="Linked events are unlinked, and go back to their Doorlist price. Bookings that are waiting to be paid lose their checkout, and refunds of Shopify payments have to be made in Shopify."
              confirm="Disconnect"
            />
          </div>
        </section>
      )}
      {(!active || query.problem === "webhooks") &&
        (shopifyCredentials() ? (
          <form action="/api/shopify/install" className="panel grid gap-4 p-5">
            <h2 className="font-display text-lg font-semibold">
              Connect a shop
            </h2>
            <input type="hidden" name="store" value={slug} />
            <label className="grid gap-1.5 text-sm font-medium">
              Shop address
              <input
                name="shop"
                className="field"
                placeholder="your-shop.myshopify.com"
                defaultValue={connection?.shopDomain}
                autoCapitalize="none"
                spellCheck={false}
                required
              />
            </label>
            <p className="text-sm text-soft">
              The shop has to sell in {store.currency}, like this store.
            </p>
            <button
              type="submit"
              className="btn btn-primary justify-self-start"
            >
              Connect
            </button>
          </form>
        ) : (
          <p className="panel p-5 text-soft">
            Shopify isn’t set up on this deployment. It needs SHOPIFY_CLIENT_ID
            and SHOPIFY_CLIENT_SECRET.
          </p>
        ))}
    </>
  );
}
