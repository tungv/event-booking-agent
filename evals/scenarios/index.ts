import type { Scenario } from "../types";
import { booking } from "./booking";
import { changes } from "./changes";
import { events } from "./events";
import { later } from "./later";
import { reports } from "./reports";
import { safety } from "./safety";
import { shopify } from "./shopify";
import { staff } from "./staff";

export const scenarios: Scenario[] = [
  ...booking,
  ...changes,
  ...safety,
  ...events,
  ...staff,
  ...shopify,
  ...reports,
  ...later,
];
