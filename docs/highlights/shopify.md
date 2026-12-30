[← Reviewer guide](../reviewer-guide.md)

# Shopify integration

Doorlist manages session capacity. Shopify sets the linked product’s price, applies discounts and processes payment. A booking can exist while payment is still pending.

1. **Reserve seats.** A booking for a linked event and its payment are inserted in one transaction. Dates booked together share a payment, with one line per booking.
2. **Start checkout.** After the transaction, Doorlist creates a Shopify draft order. A slow external request cannot hold the booking transaction open.
3. **Reconcile.** Webhooks and the settlement job trigger checks against Shopify. The booking’s payment ID preserves the connection even if staff later unlink the event.
4. **Handle a late payment.** If a withdrawn checkout is paid after replacement, reconciliation checks the original shop and uses stable refund keys to avoid duplicating refunds.

## Try it without a real shop

In [design mode](../reviewer-guide.md#design-mode), run `bun run design use shopify` in a second terminal. Open [All bookings as the owner](http://localhost:3000/s/sells-in-shopify/admin/bookings?view=all&as=owner) in **Sells in Shopify**. Compare open, paid and refunded examples. The fake checkout cannot take payment. Switching fixtures replaces disposable data. Restore the incident with `bun run design use incident`.

![The booking queue shows separate booking and Shopify payment statuses, including an expired checkout](../images/shopify.png)

[Payment logic](../../src/data/payments.ts) · [Webhook](../../src/app/api/shopify/webhooks/route.ts) · [Fake shop](../../src/shopify/fake.ts) · [Payment tests](../../tests/payments.test.ts)
