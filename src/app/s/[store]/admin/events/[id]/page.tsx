import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import { AdminTabs } from "@/components/admin-tabs";
import { Button } from "@/components/button";
import { ConfirmForm } from "@/components/confirm-form";
import { EventFields } from "@/components/event-fields";
import {
  ActionForm,
  CheckField,
  FieldNote,
  SubmitButton,
  TextArea,
} from "@/components/form";
import { MediaInput } from "@/components/media-input";
import { Select } from "@/components/select";
import { SessionFields } from "@/components/session-fields";
import { Blocks } from "@/components/skeleton";
import { EventBadge } from "@/components/status";
import { fieldStyles, linkStyles, panelStyles } from "@/components/styles";
import { getEventForStaff } from "@/data/events";
import { listHosts } from "@/data/hosts";
import {
  type Connection,
  getConnection,
  getVariantForStaff,
  listVariantsForStaff,
} from "@/data/shopify";
import type { PublicStore } from "@/data/stores";
import { DomainError } from "@/db/errors";
import { formatMoney, formatSession, toMajor } from "@/lib/format";
import { repeats } from "@/lib/repeat";
import { requireStaff } from "@/lib/session";
import { today, toLocalInput } from "@/lib/time";
import { id as idSchema } from "@/lib/validation";
import type { ShopifyVariant } from "@/shopify/client";
import {
  addAppointmentsAction,
  addSessionAction,
  cancelEventAction,
  cancelSessionAction,
  deleteEventAction,
  deleteMediaAction,
  updateEventAction,
  updateSessionAction,
  uploadMediaAction,
} from "../../actions";
import { linkEventVariantAction } from "../../shopify/actions";

type Props = PageProps<"/s/[store]/admin/events/[id]">;
type StaffEvent = NonNullable<Awaited<ReturnType<typeof getEventForStaff>>>;

export default function EditEventPage(props: Props) {
  return (
    <Suspense fallback={<Blocks count={3} height="h-64" />}>
      <EditEvent {...props} />
    </Suspense>
  );
}

async function EditEvent({ params, searchParams }: Props) {
  const { store: slug, id } = await params;
  const { store, tenant } = await requireStaff(slug);
  if (!idSchema.safeParse(id).success) notFound();
  const [event, hosts, connection] = await Promise.all([
    getEventForStaff(tenant, id),
    listHosts(tenant),
    getConnection(tenant),
  ]);
  const { q } = await searchParams;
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
            className={twMerge(linkStyles, "ml-auto text-sm")}
          >
            View public page
          </Link>
        )}
      </div>

      {connection?.status === "active" &&
        event.status === "published" &&
        !event.shopifyVariantId && (
          <p role="alert" className={twMerge(panelStyles, "p-5 font-medium")}>
            This event is published but not sold in Shopify, so there’s no
            checkout.{" "}
            {event.priceMinor > 0
              ? "Customers are asked the price set here, and payment is up to you."
              : "It’s free."}
          </p>
        )}

      <AdminTabs
        label="Event settings"
        initial={connection && q !== undefined ? "Shopify" : undefined}
        panels={{
          Details: (
            <section aria-labelledby="details">
              <h2 id="details" className="font-display text-xl font-semibold">
                Details
              </h2>
              <div className={twMerge(panelStyles, "mt-4 p-6")}>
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
                      soldInShopify={event.shopifyVariantId !== null}
                      event={{
                        ...event,
                        price: toMajor(event.priceMinor, store.currency),
                        hostIds: event.hosts.map(({ hostId }) => hostId),
                        booked: event.sessions.some((s) => s.seatsTaken > 0),
                      }}
                    />
                    <SubmitButton pending="Saving…">Save event</SubmitButton>
                  </ActionForm>
                )}
              </div>
            </section>
          ),
          Shopify: connection && (
            <ShopifyProduct
              slug={slug}
              tenant={tenant}
              event={event}
              connection={connection}
              query={typeof q === "string" ? q.trim().slice(0, 100) : ""}
            />
          ),
          Sessions: <Sessions event={event} store={store} locked={cancelled} />,
          Images: <Media event={event} slug={slug} />,
          "Cancel or delete": (
            <section aria-labelledby="end">
              <h2 id="end" className="font-display text-xl font-semibold">
                Cancel or delete
              </h2>
              <p className="mt-1 text-soft">
                Cancelling closes every open booking and queues refunds for the
                paid ones. You can delete the event only if all bookings are
                cancelled and none has a payment or Shopify checkout.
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
                  description="This permanently deletes the event, its sessions, images and cancelled bookings. This can’t be undone."
                  confirm="Delete the event"
                  dismiss="Keep the event"
                />
              </div>
            </section>
          ),
        }}
      />
    </div>
  );
}

/** The variant this event sells, and a way to pick another. */
async function ShopifyProduct({
  slug,
  tenant,
  event,
  connection,
  query,
}: {
  slug: string;
  tenant: Awaited<ReturnType<typeof requireStaff>>["tenant"];
  event: StaffEvent;
  connection: Connection;
  query: string;
}) {
  const { shopifyVariantId } = event;
  const active = connection.status === "active";
  const action = linkEventVariantAction.bind(null, slug, event.id);
  const locked = event.status === "cancelled";
  const shop = active ? await askShop(tenant, shopifyVariantId, query) : null;
  return (
    <section aria-labelledby="shopify">
      <h2 id="shopify" className="font-display text-xl font-semibold">
        Shopify product
      </h2>
      <div className={twMerge(panelStyles, "mt-4 grid gap-4 p-4")}>
        {!active && (
          <p>
            The connection to Shopify is lost. An owner has to connect it again.
          </p>
        )}
        {shop && "problem" in shop && <p role="alert">{shop.problem}</p>}
        {shopifyVariantId ? (
          <div className="grid gap-2">
            {shop && "linked" in shop && (
              <p>
                {shop.linked ? (
                  <>
                    Sold as <strong>{shop.linked.title}</strong>,{" "}
                    {formatMoney(shop.linked.priceMinor, shop.linked.currency)}{" "}
                    per seat before discounts.
                  </>
                ) : (
                  "The linked product is gone from the shop, so nobody can pay. Link another one."
                )}
              </p>
            )}
            {!active && <p>This event is linked to a product.</p>}
            <ActionForm action={action}>
              <input type="hidden" name="variantId" value="" />
              <SubmitButton variant="default" small pending="Unlinking…">
                Unlink
              </SubmitButton>
            </ActionForm>
          </div>
        ) : (
          <p className="text-soft">
            Not linked. Link a product variant to have Shopify set the price and
            take payment.
          </p>
        )}
        {shop && "variants" in shop && !locked && (
          <>
            <form
              action={`/s/${slug}/admin/events/${event.id}`}
              className="flex flex-wrap items-end gap-2 border-t border-line pt-4"
            >
              <label className="grid flex-1 gap-1.5 text-sm font-medium">
                Search products
                <input
                  key={query}
                  name="q"
                  type="search"
                  className={fieldStyles}
                  defaultValue={query}
                />
              </label>
              <Button type="submit" small>
                Search
              </Button>
            </form>
            {shop.variants.length === 0 ? (
              <p className="text-soft">No product variants match.</p>
            ) : (
              <ActionForm action={action} className="grid gap-3">
                <label
                  htmlFor="product-variant"
                  className="grid gap-1.5 text-sm font-medium"
                >
                  Product variant
                  <Select
                    id="product-variant"
                    key={`${shopifyVariantId} ${query}`}
                    name="variantId"
                    defaultValue={shopifyVariantId ?? undefined}
                  >
                    {shop.variants.map((variant) => (
                      <option key={variant.variantId} value={variant.variantId}>
                        {variant.title},{" "}
                        {formatMoney(variant.priceMinor, variant.currency)}
                      </option>
                    ))}
                  </Select>
                </label>
                {shop.variants.length >= 50 && (
                  <p className="text-[0.8125rem] text-soft">
                    These are the first 50. Search to find others.
                  </p>
                )}
                <SubmitButton
                  variant="default"
                  small
                  className="justify-self-start"
                  pending="Linking…"
                >
                  Link
                </SubmitButton>
              </ActionForm>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** What the section needs from the shop, or why it couldn't be had. */
async function askShop(
  tenant: Parameters<typeof listVariantsForStaff>[0],
  variantId: string | null,
  query: string,
): Promise<
  | { linked: ShopifyVariant | null; variants: ShopifyVariant[] }
  | { problem: string }
> {
  try {
    const [linked, variants] = await Promise.all([
      variantId ? getVariantForStaff(tenant, variantId) : null,
      listVariantsForStaff(tenant, query),
    ]);
    return { linked, variants };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { problem: error.message };
  }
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
  const now = new Date();
  const isPast = (session: StaffEvent["sessions"][number]) =>
    session.endsAt < now;
  // Out of the way, because something that repeats leaves many of them behind.
  const past = event.sessions.filter(isPast);

  const row = (session: StaffEvent["sessions"][number]) => {
    const cancelled = session.status === "cancelled";
    const minutes =
      (session.endsAt.getTime() - session.startsAt.getTime()) / 60_000;
    const { series, detached } = session;
    const index = session.seriesIndex ?? 0;
    const after = event.sessions.filter(
      (other) =>
        series !== null &&
        other.seriesId === series.id &&
        other.status === "scheduled" &&
        (other.seriesIndex ?? 0) > index,
    );
    const later = after.filter((other) => !other.detached).length;
    const kept = after.length - later;
    const follows = series && !detached && session.startsAt > now;
    return (
      <li
        key={session.id}
        id={`session-${session.id}`}
        className={twMerge(
          panelStyles,
          "scroll-mt-20 target:ring-2 target:ring-curtain",
        )}
      >
        <details>
          <summary className="flex flex-wrap items-baseline gap-x-4 px-4 py-3">
            <span
              className={`mr-auto font-medium ${cancelled ? "text-soft line-through" : ""}`}
            >
              {formatSession(session, store.timezone)}
            </span>
            {series && (
              <span className="order-last w-full text-[0.8125rem] text-soft">
                {`${repeats[series.repeat]}, ${series.endless ? `session ${index}` : `${index} of ${series.times}`}${detached ? ". Changed on its own" : ""}`}
              </span>
            )}
            <span className="text-sm text-soft tabular-nums">
              {cancelled
                ? "Cancelled"
                : `${session.seatsTaken} of ${session.capacity} booked`}
            </span>
          </summary>
          {!cancelled && !locked && (
            <div className="grid gap-4 border-t border-line p-4">
              <ActionForm
                action={updateSessionAction.bind(null, store.slug, session.id)}
                className="grid gap-4"
              >
                {/* Starts over when someone else moves the session. */}
                <SessionFields
                  key={JSON.stringify([
                    session.startsAt,
                    minutes,
                    session.capacity,
                    detached,
                    series,
                    later,
                  ])}
                  timeZone={store.timezone}
                  startsAt={toLocalInput(session.startsAt, store.timezone)}
                  duration={minutes}
                  capacity={session.capacity}
                  series={follows ? { ...series, index, later } : undefined}
                />
                {detached && !cancelled && (
                  <p className="text-[0.8125rem] text-soft">
                    This session was changed on its own, so changes to its
                    series skip it.
                  </p>
                )}
                <SubmitButton
                  variant="default"
                  small
                  className="justify-self-start"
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
                  {(later > 0 || series?.endless) && !detached && (
                    <div className="grid gap-1.5">
                      <CheckField name="later">
                        {series?.endless
                          ? "Also cancel all later sessions, and stop repeating"
                          : later === 1
                            ? "Also cancel the later session it repeats on"
                            : `Also cancel the ${later} later sessions it repeats on`}
                      </CheckField>
                      {kept > 0 && (
                        <p className="text-[0.8125rem] text-soft">
                          {kept === 1
                            ? "The one that was changed on its own stays open."
                            : `The ${kept} that were changed on their own stay open.`}
                        </p>
                      )}
                    </div>
                  )}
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
  };

  return (
    <section aria-labelledby="sessions">
      <h2 id="sessions" className="font-display text-xl font-semibold">
        Sessions
      </h2>
      <p className="mt-1 text-soft">Times are in {store.timezone}.</p>
      {/* One that repeats can add a year of them. The margin fits their outlines. */}
      <ul className="-mx-1 mt-3 grid max-h-160 gap-3 overflow-y-auto p-1">
        {event.sessions.filter((session) => !isPast(session)).map(row)}
      </ul>
      {past.length > 0 && (
        <details className="mt-3">
          <summary className="text-sm text-soft">
            {past.length === 1
              ? "1 past session"
              : `${past.length} past sessions`}
          </summary>
          <ul className="-mx-1 mt-2 grid max-h-160 gap-3 overflow-y-auto p-1">
            {past.toReversed().map(row)}
          </ul>
        </details>
      )}
      {!locked && (
        <details className={twMerge(panelStyles, "mt-3 p-4")}>
          <summary className="cursor-pointer font-semibold">
            Add appointment slots
          </summary>
          <ActionForm
            action={addAppointmentsAction.bind(null, store.slug, event.id)}
            className="mt-4 grid gap-4"
          >
            <p className="text-sm">
              Each slot is a separate session for one person. Slots run back to
              back and use the event price.
            </p>
            <label>
              First start ({store.timezone})
              <input
                className={fieldStyles}
                name="startsAt"
                type="datetime-local"
                required
              />
              <FieldNote name="startsAt" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label>
                Minutes per slot
                <input
                  className={fieldStyles}
                  type="number"
                  name="duration"
                  min="5"
                  max="20160"
                  defaultValue="30"
                  required
                />
                <FieldNote name="duration" />
              </label>
              <label>
                Slots (1–48)
                <input
                  className={fieldStyles}
                  type="number"
                  name="slots"
                  min="1"
                  max="48"
                  defaultValue="4"
                  required
                />
                <FieldNote name="slots" />
              </label>
            </div>
            <SubmitButton
              variant="default"
              small
              className="justify-self-start"
              pending="Adding…"
            >
              Add slots
            </SubmitButton>
          </ActionForm>
        </details>
      )}
      {!locked && (
        <ActionForm
          action={addSessionAction.bind(null, store.slug, event.id)}
          className={twMerge(panelStyles, "mt-3 grid gap-4 p-4")}
        >
          <h3 className="font-semibold">Add a session</h3>
          {/* Starts over, empty, after each session. */}
          <SessionFields
            key={event.sessions.length}
            timeZone={store.timezone}
            min={today(store.timezone)}
            repeats
          />
          <SubmitButton
            variant="default"
            small
            className="justify-self-start"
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
                  className={twMerge(linkStyles, "text-[0.8125rem]")}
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
          variant="default"
          small
          className="justify-self-start"
          pending="Uploading…"
        >
          Upload
        </SubmitButton>
      </ActionForm>
    </section>
  );
}
