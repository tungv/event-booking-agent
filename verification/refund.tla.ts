let key = false,
  sent = 0,
  status = "refund_requested";
export function approve() {
  if (status === "refund_requested") key = true;
}
export function decline() {
  if (!key && status === "refund_requested") status = "refund_declined";
}
export function shopAccepts() {
  if (key && sent === 0) sent = 1;
}
export function record() {
  if (sent === 1) status = "refunded";
}
export function secondApprovalCompletes() {
  if (key && status === "refund_requested") {
    sent = 1;
    status = "refunded";
  }
}
export const consistentDecision = () =>
  status !== "refund_declined" || sent === 0;
export const once = () => sent <= 1 && (status !== "refunded" || sent === 1);
