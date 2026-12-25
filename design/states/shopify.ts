/**
 * A store that sells through Shopify, with a payment in every state, one that Shopify
 * no longer lets in, and one whose app hasn't been approved yet.
 */
import type { State } from "../state";

const reason = "Something came up";

const state: State = {
  stores: [
    {
      name: "Sells in Shopify",
      currency: "AUD",
      shopify: "connected",
      people: {
        owner: { role: "owner" },
        staff: { role: "staff" },
        customer: {},
        linh: {},
      },
      events: [
        {
          title: "Every kind of payment",
          shopify: { title: "Supper ticket", price: 95 },
          sessions: [
            {
              bookings: [
                { checkout: "open" },
                { checkout: "lapsed" },
                { checkout: "expired" },
                { checkout: "paid", payment: "paid", status: "confirmed" },
                { checkout: "refunded" },
                // Its order was cancelled without giving the money back.
                {
                  checkout: "refunded",
                  refunded: 0,
                  cancelReason: "Its order was cancelled in Shopify.",
                },
                {
                  status: "cancelled",
                  payment: "refund_requested",
                  cancelReason: reason,
                  refundReason: reason,
                },
                { payment: "paid", total: 190, refunded: 50 },
                {
                  status: "cancelled",
                  payment: "refund_declined",
                  cancelReason: reason,
                },
                // Booked before the event was linked.
                { by: "linh", checkout: "none" },
              ],
            },
          ],
        },
        {
          title: "Two dates, one payment",
          shopify: { price: 40 },
          sessions: [
            { bookings: [{ group: "both" }] },
            { starts: "+14d 19:00", bookings: [{ group: "both" }] },
          ],
        },
        {
          title: "Price not available",
          shopify: { gone: true },
        },
        { title: "Published but not linked", price: 45 },
        { title: "Free and not linked", price: 0 },
        { title: "Draft to link", status: "draft" },
      ],
    },
    {
      name: "Lost its connection",
      currency: "AUD",
      shopify: "disconnected",
      events: [
        {
          title: "Still linked",
          shopify: { price: 60 },
          sessions: [
            {
              bookings: [
                { checkout: "open" },
                {
                  status: "cancelled",
                  payment: "refund_requested",
                  refundReason: reason,
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: "About to connect",
      currency: "AUD",
      shopify: "saved",
      events: [{ title: "Not for sale in Shopify yet", price: 30 }],
    },
  ],
};

export default state;
