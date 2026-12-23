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
