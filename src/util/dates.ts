/** Doorway to src/core/time (removed in phase 9). */
export {
  toDate as parseDate,
  dayStamp as localDate,
  minuteStamp as localDateTime,
  fileStamp as reportTimestamp,
  offsetStamp as isoWithOffset,
  elapsedSeconds as secondsBetween,
} from '../core/time/wall-clock';
