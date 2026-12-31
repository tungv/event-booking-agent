import { keptMoney } from "@/data/bookings-shared";
import type { RunStatus } from "@/data/traces";
import type {
  AgentName,
  BookingStatus,
  EventStatus,
  PaymentStatus,
} from "@/db/schema";
import { formatCount } from "@/lib/format";
import { agentLabel, runLabel } from "@/lib/trace-text";

const tones = {
  open: "bg-open-wash text-open",
  few: "bg-few-wash text-few",
  gone: "bg-gone-wash text-gone",
  curtain: "bg-curtain-wash text-curtain",
  fault: "bg-fault-wash text-fault",
};

function Badge({
  tone,
  children,
}: {
  tone: keyof typeof tones;
  children: string;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[0.8125rem] font-medium whitespace-nowrap ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

type Label = [keyof typeof tones, string];

const booking: Record<BookingStatus, Label> = {
  pending: ["few", "Awaiting confirmation"],
  confirmed: ["open", "Confirmed"],
  rejected: ["gone", "Declined"],
  cancelled: ["gone", "Cancelled"],
};
const payment: Record<PaymentStatus, Label | null> = {
  not_required: null,
  unpaid: ["few", "Unpaid"],
  paid: ["open", "Paid"],
  refund_requested: ["curtain", "Refund requested"],
  refunded: ["gone", "Refunded"],
  refund_declined: ["gone", "Refund declined"],
};
const event: Record<EventStatus, Label> = {
  draft: ["few", "Draft"],
  published: ["open", "Published"],
  cancelled: ["gone", "Cancelled"],
};

const run: Record<RunStatus, keyof typeof tones> = {
  running: "few",
  answered: "open",
  waiting: "curtain",
  usage_limit: "few",
  step_limit: "fault",
  token_limit: "fault",
  failed: "fault",
  left: "gone",
  unconfirmed: "gone",
  lost: "fault",
};

export function BookingBadges({
  staff = false,
  expired = false,
  inShopify = false,
  ...made
}: Parameters<typeof keptMoney>[0] & {
  staff?: boolean;
  status: BookingStatus;
  /** Its time to pay is over. */
  expired?: boolean;
  /** For staff: say that it's Shopify that takes, or took, the money. */
  inShopify?: boolean;
}) {
  const { status, paymentStatus } = made;
  const [tone, label] = booking[status];
  // An unpaid booking that's closed has nothing left to pay.
  const closed = status === "cancelled" || status === "rejected";
  let money =
    closed && paymentStatus === "unpaid" ? null : payment[paymentStatus];
  if (paymentStatus === "unpaid" && expired) {
    money = ["gone", inShopify ? "Expired" : "Payment expired"];
  } else if (inShopify && money && paymentStatus === "unpaid") {
    money = ["few", "Awaiting payment in Shopify"];
  } else if (inShopify && paymentStatus === "paid") {
    money = ["open", "Paid in Shopify"];
  } else if (keptMoney(made)) {
    money = ["few", "Not fully refunded"];
  }
  if (staff) {
    const attention =
      money && (expired || money[0] === "few" || money[0] === "curtain");
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5 text-sm text-soft [&>span]:whitespace-normal">
        {status === "pending" ? <Badge tone={tone}>{label}</Badge> : label}
        {money &&
          (attention ? (
            <Badge tone={expired ? "few" : money[0]}>{money[1]}</Badge>
          ) : (
            ` · ${money[1]}`
          ))}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      <Badge tone={tone}>{label}</Badge>
      {money && <Badge tone={money[0]}>{money[1]}</Badge>}
    </span>
  );
}

export function EventBadge({ status }: { status: EventStatus }) {
  const [tone, label] = event[status];
  return <Badge tone={tone}>{label}</Badge>;
}

export function AgentBadge({ agent }: { agent: AgentName }) {
  return <Badge tone="gone">{agentLabel[agent]}</Badge>;
}

export function RunBadge({ status }: { status: RunStatus }) {
  return <Badge tone={run[status]}>{runLabel[status]}</Badge>;
}

export function ProblemBadge({ count }: { count: number }) {
  return (
    <Badge tone="fault">
      {count === 1 ? "1 problem" : `${formatCount(count)} problems`}
    </Badge>
  );
}

export function SeatsLeft({
  remaining,
  capacity,
}: {
  remaining: number;
  capacity: number;
}) {
  if (remaining === 0) {
    return <span className="font-medium text-gone">Sold out</span>;
  }
  const few = remaining <= Math.max(3, capacity * 0.2);
  return (
    <span className={`font-medium ${few ? "text-few" : "text-open"}`}>
      {few ? "Only " : ""}
      <span className="tabular-nums">{remaining}</span> of{" "}
      <span className="tabular-nums">{capacity}</span> left
    </span>
  );
}
