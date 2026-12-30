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

## What if the customer pays in an old tab?

A customer opens checkout A, changes the seat count and pays through replacement checkout B. Now suppose the store also receives a charge against A. The correct outcome is one valid payment for B and one refund for the stale charge.

The [late-charge test](../../tests/payments.test.ts#L423) deliberately restores the original draft in the fake shop to simulate that ordering. It makes the refund call fail once, then starts two synchronization attempts. The assertions check that the shop records exactly one refund, the replacement order remains untouched and the payment stays paid. Whether a real shop permits this exact sequence remains an integration question.

## Where consistency comes from

The [webhook handler](../../src/app/api/shopify/webhooks/route.ts) authenticates the notification. [`syncPayment`](../../src/data/payments.ts#L435) asks Shopify for the current state. A second delivery can therefore trigger another check without counting as another payment.

Keeping network requests outside the transaction avoids holding database locks during Shopify calls. It also means another request can change local state in the meantime. Look for the payment lock and recheck in [payment reconciliation](../../src/data/payments.ts), then compare the [duplicate and misleading webhook tests](../../tests/shopify-webhooks.test.ts#L272).
