import { Suspense } from "react";
import { EventFields } from "@/components/event-fields";
import { ActionForm, SubmitButton } from "@/components/form";
import { Lines } from "@/components/skeleton";
import { listHosts } from "@/data/hosts";
import { requireStaff } from "@/lib/session";
import { createEventAction } from "../../actions";

type Props = PageProps<"/s/[store]/admin/events/new">;

export default function NewEventPage({ params }: Props) {
  return (
    <div className="max-w-2xl">
      <h1 className="font-display text-3xl font-bold tracking-tight">
        New event
      </h1>
      <p className="mt-2 text-soft">
        You can add sessions and images once it’s saved.
      </p>
      <div className="panel mt-6 p-6">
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
  const hosts = await listHosts(tenant);
  return (
    <ActionForm
      action={createEventAction.bind(null, slug)}
      className="grid gap-5"
    >
      <EventFields currency={store.currency} hosts={hosts} />
      <SubmitButton pending="Saving…">Save and add sessions</SubmitButton>
    </ActionForm>
  );
}
