import "server-only";
import { z } from "zod";
import { listBookingsForStaff } from "@/data/bookings";
import {
  addSessions,
  cancelSession,
  createEvent,
  deleteEvent,
  getEventForStaff,
  listEventsForStaff,
  type SessionValues,
  updateEvent,
  updateSession,
} from "@/data/events";
import { listHosts, updateHost } from "@/data/hosts";
import type { PublicStore } from "@/data/stores";
import { DomainError } from "@/db/errors";
import {
  formatAmount,
  formatMoney,
  seats,
  toMajor,
  toMinor,
} from "@/lib/format";
import { mostDates } from "@/lib/repeat";
import { toLocalInput } from "@/lib/time";
import {
  eventForm,
  hostForm,
  newSessionForm,
  reasonForm,
} from "@/lib/validation";

type Tenant = { storeId: string; userId: string | null };
const localTime = z.iso
  .datetime({ local: true, precision: -1 })
  .refine((s) => !s.endsWith("Z"));
const slot = z.object({
  startsAt: localTime.describe("Local YYYY-MM-DDTHH:mm"),
  minutes: z.number().int(),
  seats: z.number().int(),
});
const eventId = z.uuid();
const sessionId = z.uuid();
export const staffChange = z.object({
  change: z.discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("editHost"),
      hostId: z.uuid(),
      name: z.string().optional(),
      title: z.string().optional(),
      bio: z.string().optional(),
    }),
    z.strictObject({
      action: z.literal("editEvent"),
      eventId,
      title: z.string().optional(),
      summary: z.string().optional(),
      description: z.string().optional(),
      location: z.string().optional(),
      price: z.number().optional(),
      status: z.enum(["draft", "published"]).optional(),
      hostIds: z
        .array(z.uuid())
        .optional()
        .describe(
          "Complete replacement list. Preserve other hosts unless asked to remove them.",
        ),
    }),
    z.strictObject({
      action: z.literal("duplicate"),
      eventId,
      title: z.string().optional(),
      sessions: z.array(slot).min(1).max(mostDates),
    }),
    z.strictObject({ action: z.literal("deleteEvent"), eventId }),
    z.strictObject({ action: z.literal("addSession"), eventId, ...slot.shape }),
    z.strictObject({
      action: z.literal("reschedule"),
      eventId,
      sessionId,
      ...slot.partial().shape,
    }),
    z.strictObject({
      action: z.literal("cancelSession"),
      eventId,
      sessionId,
      reason: z.string().optional(),
    }),
  ]),
});

export function check<T extends z.ZodType>(
  schema: T,
  value: unknown,
  what?: string,
): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const [{ path, message }] = result.error.issues;
  throw new DomainError("INVALID", `${what ?? path.join(".")}: ${message}`);
}

function invalid(message: string): never {
  throw new DomainError("INVALID", message);
}

export const queueInput = z.object({
  view: z.enum(["review", "refunds"]),
  page: z.number().int().positive().optional(),
});
export async function reviewQueue(
  tenant: Tenant,
  store: PublicStore,
  { view, page = 1 }: z.output<typeof queueInput>,
) {
  const rows = await listBookingsForStaff(tenant, view, {
    page,
    size: 10,
    column: "created",
    direction: "ascending",
    q: "",
    filter: "",
  });
  return {
    view,
    page,
    total: rows[0]?.matchCount ?? (page === 1 ? 0 : undefined),
    entries: rows.map((row, index) => ({
      position: (page - 1) * 10 + index + 1,
      event: row.eventTitle,
      startsAt: toLocalInput(row.startsAt, store.timezone),
      bookedAt: toLocalInput(row.createdAt, store.timezone),
      seats: row.seats,
      amount: formatAmount(row.totalMinor, store.currency),
      payment: row.paymentStatus,
      shopify: !!row.paymentId,
    })),
  };
}

export const scheduleInput = z.object({
  hostId: z.uuid(),
  from: localTime.describe("Local YYYY-MM-DDTHH:mm inclusive"),
  until: localTime.describe("Local YYYY-MM-DDTHH:mm exclusive"),
});

type Window = Pick<SessionValues, "startsAt" | "endsAt">;
export function staffWork(
  tenant: Tenant,
  store: PublicStore,
  usesShopify: () => Promise<boolean>,
  removeImages?: (urls: string[]) => void,
) {
  const local = (date: Date) => toLocalInput(date, store.timezone);
  const when = (s: Window) => `${local(s.startsAt)} – ${local(s.endsAt)}`;
  const details = (s: SessionValues) => `${when(s)}, ${seats(s.capacity)}`;
  const date = (s: z.output<typeof slot>) =>
    check(newSessionForm(store.timezone), {
      startsAt: s.startsAt,
      duration: s.minutes,
      capacity: s.seats,
    });
  async function conflicts(
    ids: string[],
    windows: Window[],
    skip?: { sessionId?: string; eventId?: string },
  ) {
    if (!ids.length || !windows.length) return [];
    const events = await listEventsForStaff(tenant);
    return events
      .flatMap((e) => {
        if (e.status === "cancelled" || e.id === skip?.eventId) return [];
        const names = e.hosts
          .filter((h) => ids.includes(h.host.id))
          .map((h) => h.host.name);
        if (!names.length) return [];
        return e.sessions
          .filter(
            (s) =>
              s.status === "scheduled" &&
              s.id !== skip?.sessionId &&
              windows.some(
                (w) => s.startsAt < w.endsAt && w.startsAt < s.endsAt,
              ),
          )
          .map((s) => ({
            hosts: names,
            event: e.title,
            status: e.status,
            startsAt: local(s.startsAt),
            endsAt: local(s.endsAt),
          }));
      })
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  async function warning(
    ids: string[],
    windows: Window[],
    skip?: Parameters<typeof conflicts>[2],
  ) {
    const overlaps = await conflicts(ids, windows, skip);
    if (!overlaps.length) return "";
    return [
      "Host schedule overlaps:",
      ...overlaps
        .slice(0, 8)
        .map(
          (s) =>
            `${s.hosts.join(", ")} · ${s.event} (${s.status}) · ${s.startsAt} – ${s.endsAt}`,
        ),
      overlaps.length > 8 && `And ${overlaps.length - 8} more`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  // askFirst rehearses again on the request that carries the signed approval.
  const deletions = new Map<
    string,
    NonNullable<Parameters<typeof deleteEvent>[2]>
  >();
  const cancellations = new Map<
    string,
    { session: SessionValues; bookings: number }
  >();
  async function manage(
    { change: c }: z.output<typeof staffChange>,
    rehearse: boolean,
    toolCallId: string,
  ) {
    const actor = { ...tenant, rehearse };
    const known = await listHosts(tenant);
    const host = (id: string) =>
      known.find((h) => h.id === id) ??
      invalid("Unknown host. Check lookUpStore.");
    const result = (summary: string, label: string, eventId?: string) => ({
      summary,
      label,
      eventId,
    });
    if (c.action === "editHost") {
      const old = host(c.hostId);
      const values = check(hostForm, { ...old, ...c });
      if (
        values.name !== old.name &&
        known.some(
          (h) =>
            h.id !== old.id &&
            h.name.toLowerCase() === values.name.toLowerCase(),
        )
      )
        invalid("Another host already uses that name.");
      const changes = (["name", "title", "bio"] as const)
        .filter((k) => values[k] !== old[k])
        .map((k) => `${k}: ${old[k] || "(blank)"} → ${values[k] || "(blank)"}`);
      if (!changes.length) invalid("The host profile is unchanged.");
      await updateHost(actor, old.id, values);
      return result(
        [`Update “${old.name}” across ${old.events} events?`, ...changes].join(
          "\n\n",
        ),
        `Updated ${values.name}`,
      );
    }
    const e = await getEventForStaff(tenant, c.eventId);
    if (!e) invalid("Choose an event from lookUpStore.");
    const title = `“${e.title}” (/${e.slug})`;
    if (c.action === "deleteEvent") {
      const approved = deletions.get(toolCallId);
      if (!rehearse && !approved) invalid("Show a new deletion card.");
      const urls = await deleteEvent(actor, e.id, approved);
      if (rehearse) deletions.set(toolCallId, e);
      if (!rehearse && urls.length) removeImages?.(urls);
      return result(
        `Permanently delete ${title} [${e.status}]?\n\nThis deletes all its sessions, images and cancelled bookings. This cannot be undone.`,
        `Deleted ${e.title}`,
      );
    }
    if (e.status === "cancelled")
      invalid("Choose an active event or draft from lookUpStore.");
    const ids = e.hosts.map((h) => h.host.id).sort();
    const names = (hosts: string[]) =>
      hosts.map((id) => host(id).name).join(", ") || "No hosts";
    const scheduled = e.sessions.filter((s) => s.status === "scheduled");
    const price = toMajor(e.priceMinor, store.currency);
    const line = (...lines: string[]) => lines.filter(Boolean).join("\n\n");
    if (c.action === "editEvent") {
      if (
        c.price !== undefined &&
        (e.shopifyVariantId || (await usesShopify()))
      )
        invalid("Manage Shopify pricing on the event page.");
      if (
        c.status === "published" &&
        e.status !== "published" &&
        !e.shopifyVariantId &&
        (await usesShopify())
      )
        invalid("Link a Shopify product before publishing.");
      const { price: amount, ...values } = check(eventForm, {
        ...e,
        price,
        ...c,
      });
      const next = [...new Set(c.hostIds ?? ids)].sort();
      const changes = (
        ["title", "summary", "description", "location", "status"] as const
      )
        .filter((k) => values[k] !== e[k])
        .map((k) => `${k}: ${e[k] || "(blank)"} → ${values[k] || "(blank)"}`);
      if (price !== amount)
        changes.push(
          `Price: ${formatMoney(e.priceMinor, store.currency)} → ${formatMoney(toMinor(amount, store.currency), store.currency)}`,
        );
      if (ids.join() !== next.join())
        changes.push(`Hosts: ${names(ids)} → ${names(next)}`);
      if (!changes.length) invalid("The event is unchanged.");
      const overlap = await warning(
        next.filter((id) => !ids.includes(id)),
        scheduled.filter((s) => +s.endsAt > Date.now()),
        { eventId: e.id },
      );
      await updateEvent(
        actor,
        e.id,
        {
          ...values,
          slug: e.slug,
          priceMinor: toMinor(amount, store.currency),
        },
        next,
      );
      return result(
        line(`Update ${title}?`, ...changes, overlap),
        `Updated ${values.title}`,
        e.id,
      );
    }
    if (c.action === "duplicate") {
      const dates = c.sessions.map(date);
      if (new Set(dates.map((d) => +d.startsAt)).size !== dates.length)
        invalid("Use each start time only once.");
      const shop = !!e.shopifyVariantId || (await usesShopify());
      const { price: amount, ...values } = check(eventForm, {
        ...e,
        title: c.title ?? e.title,
        slug: `${e.slug.slice(0, 44)}-${local(dates[0].startsAt).slice(0, 10)}-${local(dates[0].startsAt).slice(11).replace(":", "")}`,
        price: shop ? 0 : price,
        status: "draft",
      });
      const overlap = await warning(ids, dates);
      const id = await createEvent(
        actor,
        { ...values, priceMinor: toMinor(amount, store.currency) },
        ids,
        dates,
      );
      return result(
        line(
          `Copy ${title} as a new draft?`,
          values.title,
          values.summary,
          values.description,
          values.location,
          names(ids),
          shop
            ? "Link a Shopify product before publishing."
            : formatMoney(e.priceMinor, store.currency),
          ...dates.map(details),
          "Bookings, images and product links are excluded.",
          overlap,
        ),
        `Created draft · ${values.title}`,
        id,
      );
    }
    if (c.action === "addSession") {
      const values = date(c);
      if (scheduled.some((s) => +s.startsAt === +values.startsAt))
        invalid("That start time is already scheduled.");
      const overlap = await warning(ids, [values]);
      await addSessions(actor, e.id, values);
      return result(
        line(
          `Add a session to ${title}?`,
          details(values),
          names(ids),
          overlap,
        ),
        `Added a session · ${e.title}`,
        e.id,
      );
    }
    const old = scheduled.find((s) => s.id === c.sessionId);
    if (!old || +old.startsAt <= Date.now())
      invalid("Choose an upcoming scheduled session of this event.");
    if (c.action === "cancelSession") {
      const { reason } = check(reasonForm, c);
      const approved = cancellations.get(toolCallId);
      if (!rehearse && !approved) invalid("Show a new cancellation card.");
      const affected = await cancelSession(
        actor,
        old.id,
        {
          reason,
          later: false,
        },
        rehearse ? undefined : approved,
      );
      if (rehearse)
        cancellations.set(toolCallId, {
          session: old,
          bookings: affected.bookings,
        });
      return result(
        line(
          `Cancel this one session of ${title}?`,
          details(old),
          `${affected.bookings} open ${affected.bookings === 1 ? "booking" : "bookings"} will be cancelled. Paid bookings go to refund review. This cannot be undone.`,
          reason && `Reason: ${reason}`,
        ),
        `Cancelled one session · ${e.title}`,
        e.id,
      );
    }
    const values = date({
      startsAt: c.startsAt ?? local(old.startsAt),
      minutes: c.minutes ?? (+old.endsAt - +old.startsAt) / 60000,
      seats: c.seats ?? old.capacity,
    });
    if (details(values) === details(old)) invalid("The session is unchanged.");
    if (
      scheduled.some((s) => s.id !== old.id && +s.startsAt === +values.startsAt)
    )
      invalid("Another session already starts then.");
    const overlap = await warning(ids, [values], { sessionId: old.id });
    await updateSession(actor, old.id, values);
    return result(
      line(
        `Change this one session of ${title}?`,
        `${details(old)} → ${details(values)}`,
        `${old.seatsTaken} booked seats stay with this session. Other dates stay unchanged.`,
        names(ids),
        overlap,
      ),
      `Updated session · ${e.title}`,
      e.id,
    );
  }
  return { manage, warning, conflicts };
}
