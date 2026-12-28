import { LegalPage } from "@/components/legal";
export const metadata = { title: "Terms of service" };
export default function Terms() {
  return (
    <LegalPage
      title={metadata.title}
      intro="These terms apply when you use Doorlist to find, book or manage events. Each store organizes its own events and sets its own booking conditions."
      sections={[
        [
          "Your account",
          "Use accurate information and keep your sign-in methods secure. Only access accounts and stores you are authorized to use. Tell us if you suspect unauthorized activity.",
        ],
        [
          "Booking an event",
          "Check the date, time, location, price and store rules before booking. A request may need staff approval or payment. Check My bookings for your current status and any changes before you travel.",
        ],
        [
          "Payments and refunds",
          "If an event uses Shopify, follow the checkout instructions to pay. For other events, the store handles any payments directly. A payment or refund status in Doorlist does not by itself transfer money. Contact the store about charges, refunds or payment disputes.",
        ],
        [
          "Changes and cancellations",
          "Availability and store rules determine whether you can move or cancel a booking. A cancellation does not guarantee a refund. If the organizer changes or cancels an event, check your booking and contact the store about available options. These terms do not limit rights you have under applicable law.",
        ],
        [
          "Using an assistant",
          "Assistants can make mistakes and can perform actions on your behalf. Review dates, seat counts and prices before confirming a request. Check the resulting booking or event record and contact the store if something looks wrong.",
        ],
        [
          "Running a store",
          "Only publish information and media you have permission to share. Keep event details and prices accurate, honor your booking commitments and use customer information only for authorized store activities. You are responsible for staff access and your connected Shopify shop.",
        ],
        [
          "Acceptable use",
          "Do not impersonate others, make fraudulent bookings, bypass access controls or disrupt the service. We may restrict access to protect users or investigate abuse. Contact us about platform problems or to request a review of an access restriction.",
        ],
      ]}
    />
  );
}
