/** Absolute gates already used for KRİTİK. Do not lower these. */
export const CRITICAL_Z_SCORE = 3.8;
export const CRITICAL_COUNT_24H = 14;
export const CRITICAL_MAGNITUDE = 4.5;

/**
 * A zone whose own daily baseline already sits near the absolute 24h critical
 * count is chronically active. 0.85 × 14 ≈ 11.9 events/day, the same regime
 * as a baseline on the order of 12–16, taken from the count gate rather than
 * any single province.
 */
export const CHRONIC_BASELINE_MIN = CRITICAL_COUNT_24H * 0.85;

/**
 * In a chronic zone, ~2× is only a weak z-score. Require a clearly higher
 * rate before z or the raw 24h count can mark the cluster critical.
 */
export const CHRONIC_MIN_RATE_RATIO = 3;

export function isChronicallyActiveBaseline(baselineDailyAvg: number): boolean {
  return baselineDailyAvg >= CHRONIC_BASELINE_MIN;
}

export function isCriticalActivity(input: {
  zScore: number;
  rateRatio: number;
  count24h: number;
  maxMagnitude: number;
  baselineDailyAvg: number;
}): boolean {
  const magnitudeJump = input.maxMagnitude >= CRITICAL_MAGNITUDE;
  if (isChronicallyActiveBaseline(input.baselineDailyAvg)) {
    return input.rateRatio >= CHRONIC_MIN_RATE_RATIO || magnitudeJump;
  }
  return (
    input.zScore >= CRITICAL_Z_SCORE ||
    input.count24h >= CRITICAL_COUNT_24H ||
    magnitudeJump
  );
}

export interface IstanbulClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export function istanbulClock(nowMs: number): IstanbulClock {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(nowMs));
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
  };
}

/** 08:30 through 24:00, and after midnight until 00:30. */
export function isDailyReminderWindow(hour: number, minute: number): boolean {
  const minutes = hour * 60 + minute;
  return minutes >= 8 * 60 + 30 || minutes <= 30;
}

/**
 * One reminder day. 00:00–00:30 still belongs to the previous Istanbul date
 * so the window that crosses midnight cannot send a second reminder.
 */
export function criticalReminderDayKey(nowMs: number): string {
  const clock = istanbulClock(nowMs);
  let year = clock.year;
  let month = clock.month;
  let day = clock.day;
  if (clock.hour === 0 && clock.minute <= 30) {
    const prev = new Date(Date.UTC(year, month - 1, day));
    prev.setUTCDate(prev.getUTCDate() - 1);
    year = prev.getUTCFullYear();
    month = prev.getUTCMonth() + 1;
    day = prev.getUTCDate();
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function shouldSendCriticalDailyReminder(params: {
  criticalActive: boolean;
  stressRising: boolean;
  nowMs: number;
  lastReminderDayKey: string | null;
}): boolean {
  if (!params.criticalActive || !params.stressRising) return false;
  const clock = istanbulClock(params.nowMs);
  if (!isDailyReminderWindow(clock.hour, clock.minute)) return false;
  return params.lastReminderDayKey !== criticalReminderDayKey(params.nowMs);
}

export function formatSurgeHitMessage(hit: {
  surgeDetectedAtStr: string;
  elapsedHours: number;
  eventLocation: string;
  eventMagnitude: number;
  distanceKm: number;
}): string {
  return `${hit.surgeDetectedAtStr} tarihli kritik artış sonrası +${hit.elapsedHours.toFixed(1)} saatte ${hit.eventLocation} konumunda M ${hit.eventMagnitude.toFixed(1)} deprem kaydedildi (küme merkezine ${hit.distanceKm.toFixed(1)} km).`;
}
