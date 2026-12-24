"use server";

import { del, put } from "@vercel/blob";
import { refresh, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { setAccountRole } from "@/data/accounts";
import { resolveBooking } from "@/data/bookings";
import type { StaffIntent } from "@/data/bookings-shared";
import {
  addMedia,
  addSessions,
  cancelEvent,
  cancelSession,
  createEvent,
  deleteEvent,
  deleteMedia,
  getEventForStaff,
  type SeriesValues,
  updateEvent,
  updateSeries,
  updateSession,
} from "@/data/events";
import { createHost, deleteHost, updateHost } from "@/data/hosts";
import { DomainError } from "@/db/errors";
import {
  type ActionState,
  InvalidForm,
  parseForm,
  runAction,
} from "@/lib/action-state";
import { tags } from "@/lib/cache-tags";
import { counted, toMinor } from "@/lib/format";
import { maxUploadBytes, mediaTypes } from "@/lib/media";
import { toRule } from "@/lib/repeat";
import { requireStaff } from "@/lib/session";
import { fromLocalInput, toLocalInput } from "@/lib/time";
import {
  cancelSessionForm,
  eventForm,
  hostForm,
  id,
  reasonForm,
  repeatForm,
  roleForm,
  seriesForm,
  sessionForm,
  staffBookingForm,
  weekdays,
} from "@/lib/validation";

// Every action calls requireStaff, and then the database checks again.

const eventPath = (store: string, eventId: string) =>
  `/s/${encodeURIComponent(store)}/admin/events/${eventId}`;

function readEvent(form: FormData, currency: string) {
  const { price, ...values } = parseForm(eventForm, form);
  return {
    values: { ...values, priceMinor: toMinor(price, currency) },
    hostIds: form.getAll("hostIds").map((value) => id.parse(value)),
  };
}

export async function createEventAction(
  slug: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    const { values, hostIds } = readEvent(form, store.currency);
    // Staff can leave the date empty, and add sessions later.
    const sessions =
      form.get("startsAt") || form.get("repeat")
        ? readNewSessions(form, store.timezone)
        : undefined;
    const eventId = await createEvent(tenant, values, hostIds, sessions);
    updateTag(tags.storeEvents(store.id));
    redirect(eventPath(slug, eventId));
  });
}

export async function updateEventAction(
  slug: string,
  eventId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    const { values, hostIds } = readEvent(form, store.currency);
    await updateEvent(tenant, id.parse(eventId), values, hostIds);
    updateTag(tags.storeEvents(store.id));
    return "Event saved.";
  });
}

export async function cancelEventAction(
  slug: string,
  eventId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    const { reason } = parseForm(reasonForm, form);
    const affected = await cancelEvent(tenant, id.parse(eventId), reason);
    updateTag(tags.storeEvents(store.id));
    return `Event cancelled, along with ${affected} open ${affected === 1 ? "booking" : "bookings"}.`;
  });
}

export async function deleteEventAction(
  slug: string,
  eventId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    const urls = await deleteEvent(tenant, id.parse(eventId));
    if (urls.length > 0) after(() => del(urls));
    updateTag(tags.storeEvents(store.id));
    redirect(`/s/${encodeURIComponent(slug)}/admin/events`);
  });
}

function readSession(form: FormData, timeZone: string) {
  const { startsAt, duration, capacity } = parseForm(sessionForm, form);
  const start = fromLocalInput(startsAt, timeZone);
  if (Number.isNaN(start.getTime())) {
    throw new InvalidForm({ startsAt: "Pick a date and time." });
  }
  const end = new Date(start.getTime() + duration * 60_000);
  return { startsAt: start, endsAt: end, capacity };
}

function readUpcomingSession(form: FormData, timeZone: string) {
  const session = readSession(form, timeZone);
  if (session.startsAt.getTime() < Date.now()) {
    throw new InvalidForm({ startsAt: "Pick a time in the future." });
  }
  return session;
}

function readSeries(
  form: FormData,
  timeZone: string,
  { repeat, times }: Pick<SeriesValues, "repeat" | "times">,
): SeriesValues {
  const first = readUpcomingSession(form, timeZone);
  const [date, startTime] = toLocalInput(first.startsAt, timeZone).split("T");
  return {
    ...toRule(date, repeat, weekdays.parse(form.getAll("weekdays"))),
    startTime,
    minutes: (first.endsAt.getTime() - first.startsAt.getTime()) / 60_000,
    capacity: first.capacity,
    times,
  };
}

/** Just the one, unless it repeats. */
function readNewSessions(form: FormData, timeZone: string) {
  return form.get("repeat")
    ? readSeries(form, timeZone, parseForm(repeatForm, form))
    : readUpcomingSession(form, timeZone);
}

export async function addSessionAction(
  slug: string,
  eventId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    const count = await addSessions(
      tenant,
      id.parse(eventId),
      readNewSessions(form, store.timezone),
    );
    updateTag(tags.storeEvents(store.id));
    return `${counted("session", count)} added.`;
  });
}

/** With `later`, also changes the ones after it in its series. */
export async function updateSessionAction(
  slug: string,
  sessionId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    if (!form.get("later")) {
      const values = readSession(form, store.timezone);
      await updateSession(tenant, id.parse(sessionId), values);
      updateTag(tags.storeEvents(store.id));
      return "Session saved.";
    }
    const { planned, ...values } = parseForm(seriesForm, form);
    const { saved, added, movedBookings } = await updateSeries(
      tenant,
      id.parse(sessionId),
      { ...readSeries(form, store.timezone, values), planned },
    );
    updateTag(tags.storeEvents(store.id));
    return [
      `${counted("session", saved)} saved`,
      added > 0 && `${added} added`,
      movedBookings > 0 &&
        `${movedBookings} open ${movedBookings === 1 ? "booking" : "bookings"} moved along`,
    ]
      .filter(Boolean)
      .join(", ")
      .concat(".");
  });
}

export async function cancelSessionAction(
  slug: string,
  sessionId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    const values = parseForm(cancelSessionForm, form);
    const { sessions, bookings } = await cancelSession(
      tenant,
      id.parse(sessionId),
      values,
    );
    updateTag(tags.storeEvents(store.id));
    return `${counted("session", sessions)} cancelled, along with ${bookings} open ${bookings === 1 ? "booking" : "bookings"}.`;
  });
}

export async function uploadMediaAction(
  slug: string,
  eventId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    const files = form
      .getAll("media")
      .filter((file): file is File => file instanceof File && file.size > 0);
    if (files.length === 0) {
      throw new InvalidForm({ media: "Choose at least one image." });
    }
    if (files.some((file) => !mediaTypes.includes(file.type))) {
      throw new InvalidForm({ media: "Use JPEG, PNG, WebP or AVIF images." });
    }
    if (files.reduce((sum, file) => sum + file.size, 0) > maxUploadBytes) {
      throw new InvalidForm({ media: "Upload at most 4 MB at a time." });
    }
    // Before uploading, so nobody fills the bucket for an event that isn't theirs.
    const event = await getEventForStaff(tenant, id.parse(eventId));
    if (!event) throw new DomainError("NOT_FOUND", "That event doesn't exist.");

    const blobs = await Promise.all(
      files.map((file) =>
        put(`stores/${store.id}/events/${event.id}/${file.name}`, file, {
          access: "public",
          addRandomSuffix: true,
          contentType: file.type,
        }),
      ),
    );
    try {
      await addMedia(
        tenant,
        event.id,
        blobs.map(({ url }) => ({ url, alt: event.title })),
      );
    } catch (error) {
      await del(blobs.map(({ url }) => url));
      throw error;
    }
    updateTag(tags.storeEvents(store.id));
    return files.length === 1 ? "Image added." : "Images added.";
  });
}

export async function deleteMediaAction(
  slug: string,
  mediaId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    const url = await deleteMedia(tenant, id.parse(mediaId));
    after(() => del(url));
    updateTag(tags.storeEvents(store.id));
    return "Image removed.";
  });
}

export async function createHostAction(
  slug: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { tenant } = await requireStaff(slug);
    await createHost(tenant, parseForm(hostForm, form));
    refresh();
    return "Host added.";
  });
}

export async function updateHostAction(
  slug: string,
  hostId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    await updateHost(tenant, id.parse(hostId), parseForm(hostForm, form));
    updateTag(tags.storeEvents(store.id)); // Event pages show their hosts.
    return "Host saved.";
  });
}

export async function deleteHostAction(
  slug: string,
  hostId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { store, tenant } = await requireStaff(slug);
    await deleteHost(tenant, id.parse(hostId));
    updateTag(tags.storeEvents(store.id));
    return "Host removed.";
  });
}

export async function setRoleAction(
  slug: string,
  accountId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { tenant } = await requireStaff(slug);
    const { role } = parseForm(roleForm, form);
    await setAccountRole(tenant, id.parse(accountId), role);
    refresh();
    return "Role changed.";
  });
}

const outcome: Record<StaffIntent, [what: string, done: string]> = {
  accept: ["booking", "accepted"],
  decline: ["booking", "declined"],
  "mark-paid": ["booking", "marked as paid"],
  cancel: ["booking", "cancelled"],
  refund: ["refund", "approved"],
  "decline-refund": ["refund", "declined"],
};

export async function resolveBookingAction(
  slug: string,
  bookingId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { tenant } = await requireStaff(slug);
    const { intent, reason, later } = parseForm(staffBookingForm, form);
    const count = await resolveBooking(
      tenant,
      id.parse(bookingId),
      intent,
      reason,
      later,
    );
    refresh();
    const [what, done] = outcome[intent];
    return `${counted(what, count)} ${done}.`;
  });
}
