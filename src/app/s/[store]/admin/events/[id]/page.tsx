import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ConfirmForm } from "@/components/confirm-form";
import { EventFields } from "@/components/event-fields";
import {
  ActionForm,
  SubmitButton,
  TextArea,
  TextField,
} from "@/components/form";
import { MediaInput } from "@/components/media-input";
import { Blocks } from "@/components/skeleton";
import { EventBadge } from "@/components/status";
import { getEventForStaff } from "@/data/events";
import { listHosts } from "@/data/hosts";
import type { PublicStore } from "@/data/stores";
import { formatSession, toMajor } from "@/lib/format";
import { requireStaff } from "@/lib/session";
import { toLocalInput } from "@/lib/time";
import { id as idSchema } from "@/lib/validation";
import {
  addSessionAction,
  cancelEventAction,
  cancelSessionAction,
  deleteEventAction,
  deleteMediaAction,
  updateEventAction,
  updateSessionAction,
  uploadMediaAction,
} from "../../actions";

type Props = PageProps<"/s/[store]/admin/events/[id]">;
type StaffEvent = NonNullable<Awaited<ReturnType<typeof getEventForStaff>>>;

export default function EditEventPage({ params }: Props) {
  return (
    <Suspense fallback={<Blocks count={3} height="h-64" />}>
      <EditEvent params={params} />
    </Suspense>
  );
}

async function EditEvent({ params }: Pick<Props, "params">) {
  const { store: slug, id } = await params;
  const { store, tenant } = await requireStaff(slug);
  if (!idSchema.safeParse(id).success) notFound();
  const [event, hosts] = await Promise.all([
    getEventForStaff(tenant, id),
    listHosts(tenant),
  ]);
  if (!event) notFound();
  const cancelled = event.status === "cancelled";

  return (
    <div className="grid gap-10">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          {event.title}
        </h1>
        <EventBadge status={event.status} />
        {event.status !== "draft" && (
          <Link
            href={`/s/${slug}/events/${event.slug}`}
            className="link ml-auto text-sm"
          >
            View public page
          </Link>
        )}
      </div>

      <div className="grid gap-x-8 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-labelledby="details">
          <h2 id="details" className="font-display text-xl font-semibold">
            Details
          </h2>
          <div className="panel mt-4 p-6">
            {cancelled ? (
              <p className="text-soft">
                This event is cancelled, so it can’t be edited any more.
              </p>
            ) : (
              <ActionForm
                action={updateEventAction.bind(null, slug, event.id)}
                className="grid gap-5"
              >
                <EventFields
                  currency={store.currency}
                  hosts={hosts}
                  event={{
                    ...event,
                    price: toMajor(event.priceMinor, store.currency),
                    hostIds: event.hosts.map(({ hostId }) => hostId),
                  }}
                />
                <SubmitButton pending="Saving…">Save event</SubmitButton>
              </ActionForm>
            )}
          </div>
        </section>

        <div className="grid content-start gap-10">
          <Sessions event={event} store={store} locked={cancelled} />
          <Media event={event} slug={slug} />
          <section aria-labelledby="end">
            <h2 id="end" className="font-display text-xl font-semibold">
              Cancel or delete
            </h2>
            <p className="mt-1 text-soft">
              Cancelling closes every open booking and queues refunds for the
              paid ones. An event can only be deleted if nobody ever booked it.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {!cancelled && (
                <ConfirmForm
                  action={cancelEventAction.bind(null, slug, event.id)}
                  trigger="Cancel event"
                  title={`Cancel ${event.title}?`}
                  description="Every open booking is cancelled too. This can’t be undone."
                  confirm="Cancel the event"
                  dismiss="Keep the event"
                >
                  <TextArea
                    name="reason"
                    label="Reason"
                    hint="Shown on every cancelled booking."
                    maxLength={300}
                    rows={2}
                  />
                </ConfirmForm>
              )}
              <ConfirmForm
                action={deleteEventAction.bind(null, slug, event.id)}
                trigger="Delete event"
                title={`Delete ${event.title}?`}
                description="Its sessions and images are deleted as well. This can’t be undone."
                confirm="Delete the event"
                dismiss="Keep the event"
              />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function SessionFields({
  startsAt,
  duration,
  capacity,
}: {
  startsAt?: string;
  duration: number;
  capacity: number;
}) {
  return (
    <div className="grid grid-cols-2 gap-4">
      <TextField
        name="startsAt"
        label="Starts"
        type="datetime-local"
        defaultValue={startsAt}
        required
        className="col-span-2"
      />
      <TextField
        name="duration"
        label="Minutes"
        type="number"
        min={5}
        defaultValue={duration}
        required
      />
      <TextField
        name="capacity"
        label="Seats"
        type="number"
        min={1}
        defaultValue={capacity}
        required
      />
    </div>
  );
}

function Sessions({
  event,
  store,
  locked,
}: {
  event: StaffEvent;
  store: PublicStore;
  locked: boolean;
}) {
  return (
    <section aria-labelledby="sessions">
      <h2 id="sessions" className="font-display text-xl font-semibold">
        Sessions
      </h2>
      <p className="mt-1 text-soft">Times are in {store.timezone}.</p>
      <ul className="mt-4 grid gap-3">
        {event.sessions.map((session) => {
          const cancelled = session.status === "cancelled";
          const minutes =
            (session.endsAt.getTime() - session.startsAt.getTime()) / 60_000;
          return (
            <li key={session.id} className="panel">
              <details>
                <summary className="flex flex-wrap items-baseline gap-x-4 px-4 py-3">
                  <span
                    className={`mr-auto font-medium ${cancelled ? "text-soft line-through" : ""}`}
                  >
                    {formatSession(session, store.timezone)}
                  </span>
                  <span className="text-sm text-soft tabular-nums">
                    {cancelled
                      ? "Cancelled"
                      : `${session.seatsTaken} of ${session.capacity} booked`}
                  </span>
                </summary>
                {!cancelled && !locked && (
                  <div className="grid gap-4 border-t border-line p-4">
                    <ActionForm
                      action={updateSessionAction.bind(
                        null,
                        store.slug,
                        session.id,
                      )}
                      className="grid gap-4"
                    >
                      <SessionFields
                        startsAt={toLocalInput(
                          session.startsAt,
                          store.timezone,
                        )}
                        duration={minutes}
                        capacity={session.capacity}
                      />
                      <SubmitButton
                        className="btn btn-small justify-self-start"
                        pending="Saving…"
                      >
                        Save session
                      </SubmitButton>
                    </ActionForm>
                    <div>
                      <ConfirmForm
                        small
                        action={cancelSessionAction.bind(
                          null,
                          store.slug,
                          session.id,
                        )}
                        trigger="Cancel session"
                        title="Cancel this session?"
                        description={`Its ${session.seatsTaken} booked seats are cancelled too. Other sessions stay open.`}
                        confirm="Cancel the session"
                        dismiss="Keep the session"
                      >
                        <TextArea
                          name="reason"
                          label="Reason"
                          hint="Shown on every cancelled booking."
                          maxLength={300}
                          rows={2}
                        />
                      </ConfirmForm>
                    </div>
                  </div>
                )}
              </details>
            </li>
          );
        })}
      </ul>
      {!locked && (
        <ActionForm
          action={addSessionAction.bind(null, store.slug, event.id)}
          className="panel mt-3 grid gap-4 p-4"
        >
          <h3 className="font-semibold">Add a session</h3>
          <SessionFields duration={120} capacity={12} />
          <SubmitButton
            className="btn btn-small justify-self-start"
            pending="Adding…"
          >
            Add session
          </SubmitButton>
        </ActionForm>
      )}
    </section>
  );
}

function Media({ event, slug }: { event: StaffEvent; slug: string }) {
  return (
    <section aria-labelledby="media">
      <h2 id="media" className="font-display text-xl font-semibold">
        Images
      </h2>
      {event.media.length > 0 && (
        <ul className="mt-4 grid grid-cols-3 gap-3">
          {event.media.map((image, index) => (
            <li key={image.id} className="grid gap-2">
              <div className="relative aspect-3/2 overflow-hidden rounded-lg">
                <Image
                  src={image.url}
                  alt={index === 0 ? "Cover" : `Image ${index + 1}`}
                  fill
                  sizes="10rem"
                  className="object-cover"
                />
              </div>
              <ActionForm action={deleteMediaAction.bind(null, slug, image.id)}>
                <SubmitButton
                  className="link text-[0.8125rem]"
                  pending="Removing…"
                >
                  {`Remove image ${index + 1}`}
                </SubmitButton>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
      <ActionForm
        action={uploadMediaAction.bind(null, slug, event.id)}
        className="mt-4 grid gap-3"
      >
        {/* Starts over, empty, after each upload. */}
        <MediaInput key={event.media.length} />
        <SubmitButton
          className="btn btn-small justify-self-start"
          pending="Uploading…"
        >
          Upload
        </SubmitButton>
      </ActionForm>
    </section>
  );
}
