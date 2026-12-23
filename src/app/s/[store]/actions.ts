"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import {
  cancelBooking,
  changeBooking,
  createBooking,
  requestRefund,
} from "@/data/bookings";
import { type ActionState, parseForm, runAction } from "@/lib/action-state";
import { requireAccount } from "@/lib/session";
import {
  bookingForm,
  cancelForm,
  changeForm,
  id,
  refundForm,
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
    const { tenant, accountId } = await requireAccount(store);
    const booking = await createBooking(tenant, accountId, values);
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
    const values = parseForm(cancelForm, form);
    const { tenant } = await requireAccount(store);
    await cancelBooking(tenant, id.parse(bookingId), values);
    refresh();
    return values.requestRefund
      ? "Booking cancelled and refund requested."
      : "Booking cancelled.";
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
