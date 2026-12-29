import { Ticket01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

export function BookingReference({ reference }: { reference: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 align-middle font-mono whitespace-nowrap"
      title="Booking reference"
    >
      <HugeiconsIcon icon={Ticket01Icon} size={15} aria-hidden="true" />
      <span className="sr-only">Booking reference </span>
      {reference}
    </span>
  );
}
