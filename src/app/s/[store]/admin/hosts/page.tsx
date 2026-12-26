import { Suspense } from "react";
import { AdminTabs } from "@/components/admin-tabs";
import { ConfirmForm } from "@/components/confirm-form";
import {
  ActionForm,
  SubmitButton,
  TextArea,
  TextField,
} from "@/components/form";
import { Blocks } from "@/components/skeleton";
import { listHosts } from "@/data/hosts";
import { requireStaff } from "@/lib/session";
import {
  createHostAction,
  deleteHostAction,
  updateHostAction,
} from "../actions";

type Props = PageProps<"/s/[store]/admin/hosts">;

export default function HostsPage({ params }: Props) {
  return (
    <>
      <h1 className="font-display text-3xl font-bold tracking-tight">Hosts</h1>
      <p className="mt-2 text-soft">
        The people who run your events. Assign them on each event’s page.
      </p>
      <div className="mt-6">
        <Suspense fallback={<Blocks count={3} height="h-16" />}>
          <Hosts params={params} />
        </Suspense>
      </div>
    </>
  );
}

function HostFields({
  host,
}: {
  host?: { name: string; title: string; bio: string };
}) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="name"
          label="Name"
          defaultValue={host?.name}
          required
          maxLength={80}
        />
        <TextField
          name="title"
          label="What they do"
          defaultValue={host?.title}
          maxLength={80}
        />
      </div>
      <TextArea
        name="bio"
        label="About them"
        defaultValue={host?.bio}
        maxLength={600}
        rows={3}
      />
    </>
  );
}

async function Hosts({ params }: Pick<Props, "params">) {
  const { store: slug } = await params;
  const { tenant } = await requireStaff(slug);
  const hosts = await listHosts(tenant);
  return (
    <AdminTabs
      label="Hosts"
      panels={{
        Hosts: (
          <ul className="grid content-start gap-3">
            {hosts.length === 0 && (
              <li className="panel p-6 text-soft">
                Nobody yet. Add your first host.
              </li>
            )}
            {hosts.map((host) => (
              <li key={host.id} className="panel">
                <details>
                  <summary className="flex flex-wrap items-baseline gap-x-3 px-5 py-4">
                    <span className="font-medium">{host.name}</span>
                    <span className="mr-auto text-sm text-soft">
                      {host.title}
                    </span>
                    <span className="text-sm text-soft">
                      {host.events} {host.events === 1 ? "event" : "events"}
                    </span>
                  </summary>
                  <div className="grid gap-4 border-t border-line p-5">
                    <ActionForm
                      action={updateHostAction.bind(null, slug, host.id)}
                      className="grid gap-4"
                    >
                      <HostFields host={host} />
                      <SubmitButton
                        className="btn btn-small justify-self-start"
                        pending="Saving…"
                      >
                        Save host
                      </SubmitButton>
                    </ActionForm>
                    <div>
                      <ConfirmForm
                        small
                        action={deleteHostAction.bind(null, slug, host.id)}
                        trigger="Remove host"
                        title={`Remove ${host.name}?`}
                        description={
                          host.events > 0
                            ? `They’ll be taken off ${host.events} ${host.events === 1 ? "event" : "events"}.`
                            : "They aren’t assigned to any event."
                        }
                        confirm="Remove"
                        dismiss="Keep"
                      />
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        ),
        "Add a host": (
          <ActionForm
            action={createHostAction.bind(null, slug)}
            className="panel grid content-start gap-4 self-start p-5"
          >
            <h2 className="font-display text-lg font-semibold">Add a host</h2>
            <HostFields />
            <SubmitButton pending="Adding…">Add host</SubmitButton>
          </ActionForm>
        ),
      }}
    />
  );
}
