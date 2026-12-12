import { afterEach, describe, expect, it } from 'vitest';
import {
  COMPANY_UTC_OFFSET_MINUTES,
  companyDayInstant,
  companyDayKey,
  companyDayStartInput,
  companyInput,
  formatCompanyDateTime,
  formatCompanyTime,
  parseCompanyInput,
  toCompanyWall,
} from './company-time';

// Round 1 test finding 4: DCC works in company time (company time, UTC+3), the same on every computer. These tests move the computer's own
// time zone around (zones with and without daylight saving, a half-hour zone, one that changes at midnight, one at UTC+14) and walk a whole year
// in half-hour steps, so a computer's zone can never again leak into what the calendar, the schedule box or the filters say.
const COMPUTER_ZONES = [
  'Etc/GMT-3',
  'Asia/Dubai',
  'America/New_York',
  'Europe/London',
  'Pacific/Kiritimati',
  'Australia/Lord_Howe',
  'America/St_Johns',
  'America/Havana',
];

const originalZone = process.env.TZ;
afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (wall: Date) =>
  `${wall.getFullYear()}-${pad(wall.getMonth() + 1)}-${pad(wall.getDate())}`;

describe('company time', () => {
  it('is company time, UTC+3', () => {
    expect(COMPANY_UTC_OFFSET_MINUTES).toBe(180);
    expect(companyInput(new Date('2026-12-03T06:00:00.000Z'))).toBe('2026-12-03T09:00');
  });

  it('reads what is typed as the company clock, and refuses what is not a real date and time', () => {
    expect(parseCompanyInput('2026-12-03T09:00')?.toISOString()).toBe('2026-12-03T06:00:00.000Z');
    expect(parseCompanyInput('2026-12-03')?.toISOString()).toBe('2026-12-02T21:00:00.000Z');
    expect(parseCompanyInput('2026-12-03', true)?.toISOString()).toBe('2026-12-03T20:59:59.999Z');
    for (const bad of [
      '2026-02-31',
      '2026-12-03T25:00',
      '2026-12-03T09:60',
      'tomorrow',
      '',
      '2026-12-03T09:00Z',
    ])
      expect(parseCompanyInput(bad), bad).toBeNull();
  });

  it('names the zone and shows the same text whatever the computer', () => {
    for (const zone of COMPUTER_ZONES) {
      process.env.TZ = zone;
      expect(formatCompanyDateTime('2026-12-03T06:00:00.000Z'), zone).toMatch(/9:00:00\sAM GMT\+3/);
      expect(formatCompanyTime('2026-12-03T06:00:00.000Z'), zone).toMatch(/^0?9:00\sAM$/);
    }
  });

  for (const zone of COMPUTER_ZONES)
    it(`is exact for every half hour of a year on a computer set to ${zone}`, () => {
      process.env.TZ = zone;
      const start = Date.UTC(2026, 0, 1);
      for (let step = 0; step < 2 * 24 * 366; step += 1) {
        const instant = new Date(start + step * 30 * 60_000);
        const text = companyInput(instant);
        const label = `${zone} ${instant.toISOString()}`;
        // what is typed comes back as the same instant
        expect(parseCompanyInput(text)?.getTime(), label).toBe(instant.getTime());
        // the day is the company's day, by every route the screens use
        expect(companyDayKey(instant), label).toBe(text.slice(0, 10));
        expect(dayOf(toCompanyWall(instant)), label).toBe(text.slice(0, 10));
        // the time of day is read from the instant, never from a shifted date
        const [hour, minute] = formatCompanyTime(instant)
          .replace(/\s?[AP]M/i, '')
          .split(':');
        const [wantHour, wantMinute] = text.slice(11).split(':');
        expect(Number(hour) % 12, label).toBe(Number(wantHour) % 12);
        expect(minute, label).toBe(wantMinute);
        // the start of the company's day, as the API range wants it
        expect(companyInput(companyDayInstant(toCompanyWall(instant))), label).toBe(
          `${text.slice(0, 10)}T00:00`,
        );
      }
      // 17,568 instants with seven checks each: about 5 s on this PC when idle, which is the default limit, so a busy machine failed it.
      // The work is the point of the test, so it gets room instead of fewer checks.
    }, 60_000);

  it('"tomorrow at 9:00" and the filters\' day starts are the company\'s, wherever the computer is', () => {
    for (const zone of COMPUTER_ZONES) {
      process.env.TZ = zone;
      const day = toCompanyWall(new Date('2026-12-03T06:00:00.000Z'));
      expect(companyInput(companyDayInstant(day, 9)), zone).toBe('2026-12-03T09:00');
      expect(companyDayStartInput(0), zone).toMatch(/T00:00$/);
      expect(companyDayStartInput(6), zone).toMatch(/T00:00$/);
    }
  });
});
