import "server-only";
import { cache } from "react";
import { getAvailability } from "@/data/events";

/** One live query per request, shared by every component that shows seats. */
export const getLiveSessions = cache((storeId: string) =>
  getAvailability({ storeId, userId: null }),
);
