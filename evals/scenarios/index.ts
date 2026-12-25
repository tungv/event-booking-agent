import type { Scenario } from "../types";
import { booking } from "./booking";
import { changes } from "./changes";
import { events } from "./events";
import { reports } from "./reports";
import { safety } from "./safety";

export const scenarios: Scenario[] = [
  ...booking,
  ...changes,
  ...safety,
  ...events,
  ...reports,
];
