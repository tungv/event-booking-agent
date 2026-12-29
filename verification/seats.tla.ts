// One serialized reservation attempt per step. Postgres owns the capacity check.
let remaining = 5;
export function reserve(seats: 1 | 2 | 3 | 4 | 5) {
  if (seats <= remaining) remaining -= seats;
}
export const capacity = () => remaining >= 0 && remaining <= 5;
