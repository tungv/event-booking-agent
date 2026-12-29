import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { EventFields } from "@/components/event-fields";
import { ActionForm, SubmitButton } from "@/components/form";
import { SessionFields } from "@/components/session-fields";
import { Lines } from "@/components/skeleton";
import { panelStyles } from "@/components/styles";
import { listHosts } from "@/data/hosts";
import { getConnection } from "@/data/shopify";
import { requireStaff } from "@/lib/session";
import { today } from "@/lib/time";
import { createEventAction } from "../../actions";

type Props = PageProps<"/s/[store]/admin/events/new">;

export default function NewEventPage({ params }: Props) {
  return (
    <div className="max-w-2xl">
      <h1 className="font-display text-3xl font-bold tracking-tight">
        New event
      </h1>
      <p className="mt-2 text-soft">
        You can add images and other sessions once it’s saved.
      </p>
      <div className={twMerge(panelStyles, "mt-6 p-6")}>
        <Suspense fallback={<Lines count={8} />}>
          <NewEventForm params={params} />
        </Suspense>
      </div>
    </div>
  );
}

async function NewEventForm({ params }: Pick<Props, "params">) {
  const { store: slug } = await params;
  const { store, tenant } = await requireStaff(slug);
  const [hosts, connection] = await Promise.all([
    listHosts(tenant),
    getConnection(tenant),
  ]);
  return (
    <ActionForm
      action={createEventAction.bind(null, slug)}
      className="grid gap-5"
    >
      {connection?.status === "active" && (
        <p className="text-sm text-soft">
          To sell it in Shopify, link it to a product once it’s created. Until
          then, publishing it makes it free, or priced here with no checkout.
        </p>
      )}
      <EventFields currency={store.currency} hosts={hosts} />
      <fieldset className="min-w-0 border-t border-line pt-5">
        <legend className="float-left font-display text-lg font-semibold">
          First session
        </legend>
        <p className="clear-both mb-4 text-sm text-soft">
          Times are in {store.timezone}. Leave the date empty to add sessions
          later.
        </p>
        <SessionFields
          timeZone={store.timezone}
          min={today(store.timezone)}
          optional
          repeats
        />
      </fieldset>
      <SubmitButton pending="Creating…">Create event</SubmitButton>
    </ActionForm>
  );
}
