"use client";

import { useSyncExternalStore } from "react";
import { fmtAt, fmtDay, fmtFullDay, fmtLongDay } from "@/lib/shared/format";

const FORMATS = { at: fmtAt, day: fmtDay, longDay: fmtLongDay, fullDay: fmtFullDay };
const never = () => () => {};

/**
 * A timestamp in the reader's own time zone. The server doesn't know that zone, so the page arrives with
 * the UTC time and this swaps in the local one as soon as it's hydrated. Formatting a timestamp directly
 * in a client component instead makes the two renders differ, and React throws the server's page away.
 */
export function LocalTime({ iso, format = "at" }: { iso: string | null | undefined; format?: keyof typeof FORMATS }) {
  const hydrated = useSyncExternalStore(never, () => true, () => false);
  if (!iso) return null;
  return <time dateTime={iso}>{FORMATS[format](iso, hydrated ? undefined : "UTC")}</time>;
}
