"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import {
  cancelBooking,
  cancelBookingsFrom,
  changeBooking,
  createBookings,
  requestRefund,
} from "@/data/bookings";
import {
  type ActionState,
  InvalidForm,
  parseForm,
  runAction,
} from "@/lib/action-state";
import { counted } from "@/lib/format";
import { requireAccount } from "@/lib/session";
import {
  bookingForm,
  cancelForm,
  changeForm,
  id,
  refundForm,
  sessionIds,
} from "@/lib/validation";

// The arguments bound to these actions come back from the browser, so treat
// them as untrusted. `requireAccount` works out who is asking, and the database
// decides whether that person may do it.

export async function bookAction(
  store: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const values = parseForm(bookingForm, form);
    const dates = sessionIds.safeParse(form.getAll("sessionId"));
    if (!dates.success) {
      throw new InvalidForm({ sessionId: dates.error.issues[0].message });
    }
    const { tenant, accountId } = await requireAccount(store);
    const [booking] = await createBookings(tenant, accountId, {
      ...values,
      sessionIds: dates.data,
    });
    redirect(`/s/${encodeURIComponent(store)}/bookings/${booking.id}`);
  });
}

export async function changeBookingAction(
  store: string,
  bookingId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const values = parseForm(changeForm, form);
    const { tenant } = await requireAccount(store);
    await changeBooking(tenant, id.parse(bookingId), values);
    refresh();
    return "Booking changed. The store will confirm it again.";
  });
}

export async function cancelBookingAction(
  store: string,
  bookingId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { later, ...values } = parseForm(cancelForm, form);
    const { tenant } = await requireAccount(store);
    let count = 1;
    if (later) {
      count = await cancelBookingsFrom(tenant, id.parse(bookingId), values);
    } else {
      await cancelBooking(tenant, id.parse(bookingId), values);
    }
    refresh();
    return `${counted("booking", count)} cancelled${values.requestRefund ? " and refund requested" : ""}.`;
  });
}

export async function requestRefundAction(
  store: string,
  bookingId: string,
  state: ActionState,
  form: FormData,
) {
  return runAction(state, form, async () => {
    const { reason } = parseForm(refundForm, form);
    const { tenant } = await requireAccount(store);
    await requestRefund(tenant, id.parse(bookingId), reason);
    refresh();
    return "Refund requested.";
  });
}
