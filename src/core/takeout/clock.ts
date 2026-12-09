/** Converting UTC Takeout timestamps and note timestamps into comparable minute strings. */

const MS_PER_MINUTE = 60_000;
const OFFSET_TAIL = /(Z|([+-])(\d{2}):?(\d{2}))$/;
const NOTE_MINUTE_PREFIX = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/;

/** Format a Date as `YYYY-MM-DD HH:MM` in the requested or local time zone. */
export function localMinute(date: Date, timeZone?: string): string {
  const fmtOptions: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...(timeZone !== undefined ? { timeZone } : {}),
  };
  return date.toLocaleString('sv-SE', fmtOptions).replace('T', ' ');
}

/** Parse the trailing UTC offset (`Z` or `±HH:MM` / `±HHMM`) in minutes east of UTC. */
export function offsetOf(iso: string | null | undefined): number | undefined {
  if (iso == null) return undefined;
  const hit = OFFSET_TAIL.exec(iso);
  if (!hit) return undefined;
  if (hit[1] === 'Z') return 0;
  const hours = Number(hit[3]);
  const minutes = Number(hit[4]);
  const sign = hit[2] === '-' ? -1 : 1;
  return sign * (hours * 60 + minutes);
}

/** Format a Date at a fixed minute offset east of UTC, or in a named/local time zone. */
export function minuteAt(date: Date, offset?: number, timeZone?: string): string {
  if (offset === undefined) return localMinute(date, timeZone);
  const shifted = new Date(date.getTime() + offset * MS_PER_MINUTE);
  return shifted.toISOString().slice(0, 16).replace('T', ' ');
}

/** Normalize a note message timestamp into `YYYY-MM-DD HH:MM`, or null when unreadable. */
export function noteMinute(
  time: string | null | undefined,
  timeZone?: string,
  offset?: number,
): string | null {
  if (!time) return null;
  if (NOTE_MINUTE_PREFIX.test(time)) return time.slice(0, 16);
  const instant = new Date(time);
  if (Number.isNaN(instant.getTime())) return null;
  return minuteAt(instant, offset, timeZone);
}

/** The three minute strings around a Takeout ISO timestamp (`-1m`, `0m`, `+1m`). */
export function adjacentMinutes(
  iso: string,
  offset?: number,
  timeZone?: string,
): [string, string, string] {
  const center = new Date(iso).getTime();
  return [
    minuteAt(new Date(center - MS_PER_MINUTE), offset, timeZone),
    minuteAt(new Date(center), offset, timeZone),
    minuteAt(new Date(center + MS_PER_MINUTE), offset, timeZone),
  ];
}
