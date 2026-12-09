/** Dates as the user's (or a given) time zone shows them, for names and notes. */

export type When = string | Date;

/** A Date from a Date or any text `new Date` understands; throws when invalid. */
export function toDate(when: When): Date {
  const moment = typeof when === 'string' ? new Date(when) : when;
  if (Number.isFinite(moment.valueOf())) return moment;
  throw new Error(`Invalid date: ${String(when)}`);
}

const PART_NAMES = ['year', 'month', 'day', 'hour', 'minute', 'second'] as const;
type PartName = (typeof PART_NAMES)[number];

/** The six calendar numbers (as 2-digit text, year in full) of a moment in a zone. */
function wallClock(moment: Date, zone: string | undefined): Record<PartName, string> {
  const twoDigit = { hour: '2-digit', minute: '2-digit', second: '2-digit' } as const;
  const parts = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...twoDigit,
    hourCycle: 'h23',
    timeZone: zone,
  }).formatToParts(moment);
  const found = new Map(parts.map((part) => [part.type, part.value]));
  return Object.fromEntries(PART_NAMES.map((name) => [name, found.get(name) ?? ''])) as Record<
    PartName,
    string
  >;
}

const TOKENS: Record<string, PartName> = {
  YYYY: 'year',
  MM: 'month',
  DD: 'day',
  hh: 'hour',
  mm: 'minute',
  ss: 'second',
};

/** Fills the tokens (YYYY MM DD hh mm ss) of `pattern` with the zone's calendar values. */
function render(pattern: string, when: When, zone: string | undefined): string {
  const clock = wallClock(toDate(when), zone);
  return pattern.replace(/YYYY|MM|DD|hh|mm|ss/g, (token) => clock[TOKENS[token] as PartName]);
}

/** `YYYY-MM-DD`. */
export const dayStamp = (when: When, zone?: string) => render('YYYY-MM-DD', when, zone);

/** `YYYY-MM-DD HH:MM`. */
export const minuteStamp = (when: When, zone?: string) => render('YYYY-MM-DD hh:mm', when, zone);

/** `YYYY-MM-DD-HHMM`, for report file names. */
export const fileStamp = (when: When, zone?: string) => render('YYYY-MM-DD-hhmm', when, zone);

/** `YYYY-MM-DDTHH:MM:SS±HH:MM` in the zone, with its UTC offset. */
export function offsetStamp(when: When, zone?: string): string {
  const moment = toDate(when);
  const clock = wallClock(moment, zone);
  const [y = 0, mo = 1, d = 1, h = 0, mi = 0, s = 0] = PART_NAMES.map((name) =>
    Number(clock[name]),
  );
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const wholeSeconds = moment.valueOf() - (((moment.valueOf() % 1000) + 1000) % 1000);
  const shift = Math.round((wall - wholeSeconds) / 60000);
  const [hours, minutes] = [Math.trunc(Math.abs(shift) / 60), Math.abs(shift) % 60];
  const zoneText = `${shift < 0 ? '-' : '+'}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  return render('YYYY-MM-DDThh:mm:ss', moment, zone) + zoneText;
}

/** Seconds from `start` to `end`, when both are given and the gap is positive. */
export function elapsedSeconds(start?: string | null, end?: string | null): number | undefined {
  const seconds = (Date.parse(end ?? '') - Date.parse(start ?? '')) / 1000;
  return seconds > 0 && Number.isFinite(seconds) ? seconds : undefined;
}
