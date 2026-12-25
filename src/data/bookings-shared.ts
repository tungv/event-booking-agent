import type { PaymentStatus } from "@/db/schema";

// Plain values that client components and validation can import too.
export const bookingViews = ["review", "unpaid", "refunds", "all"] as const;
export type BookingView = (typeof bookingViews)[number];

export const staffIntents = [
  "accept",
  "decline",
  "mark-paid",
  "cancel",
  "refund",
  "decline-refund",
] as const;
export type StaffIntent = (typeof staffIntents)[number];

/**
 * Its order was cancelled in Shopify, and not all of the money went back. That
 * closes it like a refund, so say that it wasn't one.
 */
export const keptMoney = (booking: {
  paymentId: string | null;
  paymentStatus: PaymentStatus;
  totalMinor: number;
  refundedMinor: number;
}) =>
  booking.paymentId !== null &&
  booking.paymentStatus === "refunded" &&
  booking.refundedMinor < booking.totalMinor;
