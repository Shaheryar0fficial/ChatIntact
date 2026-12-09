import { describe, expect, it } from 'vitest';
import {
  dayStamp,
  elapsedSeconds,
  fileStamp,
  minuteStamp,
  offsetStamp,
  toDate,
} from '../../src/core/time/wall-clock';

// 23:05 UTC on 30 June is already 1 July in Tokyo (UTC+9) and still 30 June in Chicago.
const NIGHT = '2024-06-30T23:05:42.900Z';

describe('toDate', () => {
  it('passes a Date through and parses text', () => {
    const d = new Date(0);
    expect(toDate(d)).toBe(d);
    expect(toDate('1999-12-31T00:00:00Z').getTime()).toBe(946598400000);
  });

  it('throws on nonsense', () => {
    expect(() => toDate('next tuesday-ish')).toThrow('Invalid date: next tuesday-ish');
    expect(() => toDate(new Date(NaN))).toThrow('Invalid date: Invalid Date');
  });
});

describe('stamps', () => {
  it('reads the calendar in the given zone', () => {
    expect(dayStamp(NIGHT, 'Asia/Tokyo')).toBe('2024-07-01');
    expect(dayStamp(NIGHT, 'America/Chicago')).toBe('2024-06-30');
    expect(minuteStamp(NIGHT, 'Asia/Tokyo')).toBe('2024-07-01 08:05');
    expect(fileStamp(NIGHT, 'UTC')).toBe('2024-06-30-2305');
  });

  it('uses 00 for midnight', () => {
    expect(minuteStamp('2024-01-02T00:00:00Z', 'UTC')).toBe('2024-01-02 00:00');
  });

  it('writes the offset', () => {
    expect(offsetStamp(NIGHT, 'Asia/Tokyo')).toBe('2024-07-01T08:05:42+09:00');
    expect(offsetStamp(NIGHT, 'America/Chicago')).toBe('2024-06-30T18:05:42-05:00');
    expect(offsetStamp(NIGHT, 'UTC')).toBe('2024-06-30T23:05:42+00:00');
    expect(offsetStamp(NIGHT, 'Asia/Kathmandu')).toBe('2024-07-01T04:50:42+05:45');
  });
});

describe('elapsedSeconds', () => {
  it('measures a positive gap', () => {
    expect(elapsedSeconds('2024-05-05T10:00:00Z', '2024-05-05T10:00:12.5Z')).toBe(12.5);
  });

  it('gives nothing for missing, reversed, equal or bad times', () => {
    expect(elapsedSeconds(undefined, '2024-05-05T10:00:00Z')).toBeUndefined();
    expect(elapsedSeconds('', '2024-05-05T10:00:00Z')).toBeUndefined();
    expect(elapsedSeconds('2024-05-05T10:00:09Z', '2024-05-05T10:00:00Z')).toBeUndefined();
    expect(elapsedSeconds('2024-05-05T10:00:00Z', '2024-05-05T10:00:00Z')).toBeUndefined();
    expect(elapsedSeconds('soon', 'later')).toBeUndefined();
  });
});
