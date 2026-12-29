import {
  GridListAction,
  GridListCell,
  GridListRow,
  GridListRowHeader,
} from "@tungv/ui-sdk-grid-list";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { AdminTabs } from "@/components/admin-tabs";
import { buttonStyles } from "@/components/button";
import { ConfirmForm } from "@/components/confirm-form";
import {
  ActionForm,
  SubmitButton,
  TextArea,
  TextField,
} from "@/components/form";
import { Blocks } from "@/components/skeleton";
import { StaffGrid } from "@/components/staff-grid";
import { StaffListBoundary } from "@/components/staff-list-boundary";
import { panelStyles } from "@/components/styles";
import { listHosts } from "@/data/hosts";
import { requireStaff } from "@/lib/session";
import { staffListView } from "@/lib/staff-list";
import {
  createHostAction,
  deleteHostAction,
  updateHostAction,
} from "../actions";

type Props = PageProps<"/s/[store]/admin/hosts">;

export default function HostsPage(props: Props) {
  return (
    <>
      <h1 className="font-display text-3xl font-bold tracking-tight">Hosts</h1>
      <p className="mt-2 text-soft">
        The people who run your events. Assign them on each event’s page.
      </p>
      <div className="mt-6">
        <StaffListBoundary name="hosts">
          <Suspense fallback={<Blocks count={3} height="h-16" />}>
            <Hosts {...props} />
          </Suspense>
        </StaffListBoundary>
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

async function Hosts({ params, searchParams }: Props) {
  const { store: slug } = await params;
  const { tenant } = await requireStaff(slug);
  const view = staffListView(
    await searchParams,
    ["name", "title", "events"],
    ["assigned", "unassigned"],
    "assignment",
  );
  const hosts = await listHosts(tenant, view);
  return (
    <AdminTabs
      label="Hosts"
      panels={{
        Hosts: (
          <StaffGrid
            view={view}
            count={hosts[0]?.matchCount ?? 0}
            noun="host"
            placeholder="Search names or titles"
            filterKey="assignment"
            filters={{
              "": "All hosts",
              assigned: "Assigned",
              unassigned: "Unassigned",
            }}
            columns={{ name: "Host", title: "Title", events: "Events" }}
            layout="grid-cols-[minmax(0,1fr)_minmax(4rem,1fr)_auto]"
            empty="Nobody yet. Add your first host."
          >
            {hosts.map((host) => (
              <GridListRow
                key={host.id}
                value={host.id}
                className="scroll-my-16 gap-y-2 px-4 py-4 wrap-anywhere"
              >
                <GridListRowHeader className="font-medium">
                  <Dialog>
                    <GridListAction
                      render={<DialogTrigger />}
                      className="text-left text-curtain underline underline-offset-4 after:absolute after:inset-0"
                    >
                      {host.name}
                    </GridListAction>
                    <DialogBackdrop />
                    <DialogContent className="max-h-[90dvh] w-[min(34rem,94vw)] overflow-y-auto p-5">
                      <div className="flex items-center justify-between gap-2">
                        <DialogTitle className="text-lg font-semibold">
                          Edit {host.name}
                        </DialogTitle>
                        <DialogClose className={buttonStyles({ small: true })}>
                          Close
                        </DialogClose>
                      </div>
                      <div className="grid gap-4 border-t border-line p-5">
                        <ActionForm
                          action={updateHostAction.bind(null, slug, host.id)}
                          className="grid gap-4"
                        >
                          <HostFields host={host} />
                          <SubmitButton
                            variant="default"
                            small
                            className="justify-self-start"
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
                    </DialogContent>
                  </Dialog>
                </GridListRowHeader>
                <GridListCell className="text-sm text-soft">
                  {host.title || "—"}
                </GridListCell>
                <GridListCell className="text-sm tabular-nums">
                  {host.events}
                </GridListCell>
              </GridListRow>
            ))}
          </StaffGrid>
        ),
        "Add a host": (
          <ActionForm
            action={createHostAction.bind(null, slug)}
            className={twMerge(
              panelStyles,
              "grid content-start gap-4 self-start p-5",
            )}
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
