import type { Scenario } from "../types";
import { booking } from "./booking";
import { changes } from "./changes";
import { safety } from "./safety";

export const scenarios: Scenario[] = [...booking, ...changes, ...safety];
