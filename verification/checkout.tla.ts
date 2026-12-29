let replaced = false,
  oldPaid = false,
  currentPaid = false,
  recorded = false,
  checked = false,
  refunds = 0;
export function resize() {
  if (!replaced && !currentPaid) {
    replaced = true;
    checked = false;
  }
}
export function payPreviousTab() {
  if (replaced && !oldPaid) {
    oldPaid = true;
    checked = false;
  }
}
export function payCurrent() {
  if (!currentPaid) {
    currentPaid = true;
    if (!replaced) oldPaid = true;
    checked = false;
  }
}
export function sync() {
  recorded = currentPaid;
  if (replaced && oldPaid) refunds = 1;
  checked = true;
}
export const accounted = () =>
  !(checked && replaced && oldPaid && !recorded && refunds === 0);
export const singleCharge = () =>
  !(checked && replaced && oldPaid && currentPaid && refunds === 0);
export const recordedOnlyAfterPayment = () => !recorded || currentPaid;
export const synchronized = () => !checked || recorded === currentPaid;
export const refundRequiresPayment = () =>
  refunds === 0 || oldPaid || currentPaid;
