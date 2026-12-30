import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { EarthquakeEvent, RegionalForecast, SwarmAlert } from '../src/types/seismic.ts';
import {
  criticalReminderDayKey,
  formatSurgeHitMessage,
  isCriticalActivity,
  shouldSendCriticalDailyReminder,
} from './criticalRules.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sismikgoz-critical-'));
process.env.SISMIKGOZ_DATA_DIR = tmp;

const { detectSwarms } = await import('./forecastEngine.ts');
const { resetSurgeVerificationForTests, syncCriticalSurgeVerification } = await import(
  './surgeVerificationLog.ts'
);
const { evaluateAndDispatchNotifications, resetNotificationCachesForTests } = await import(
  './notificationService.ts'
);

const DAY = 24 * 60 * 60 * 1000;

function quake(
  id: string,
  latitude: number,
  longitude: number,
  magnitude: number,
  timestamp: number,
): EarthquakeEvent {
  return {
    id,
    source: 'AFAD',
    timestamp,
    isoDate: new Date(timestamp).toISOString(),
    localTimeStr: '16.06.2026 12:00:00',
    latitude,
    longitude,
    depthKm: 8,
    magnitude,
    magnitudeType: 'ML',
    location: 'Test',
    province: 'Balıkesir',
    energyJoules: 1e9,
  };
}

test('chronic zone is not critical on a weak z-score alone', () => {
  assert.equal(
    isCriticalActivity({
      zScore: 3.97,
      rateRatio: 2.14,
      count24h: 16,
      maxMagnitude: 4.0,
      baselineDailyAvg: 13,
    }),
    false,
  );
  assert.equal(
    isCriticalActivity({
      zScore: 3.9,
      rateRatio: 2.1,
      count24h: 6,
      maxMagnitude: 3.2,
      baselineDailyAvg: 1,
    }),
    true,
  );
  assert.equal(
    isCriticalActivity({
      zScore: 2,
      rateRatio: 1.4,
      count24h: 14,
      maxMagnitude: 3.1,
      baselineDailyAvg: 2,
    }),
    true,
  );
  assert.equal(
    isCriticalActivity({
      zScore: 6,
      rateRatio: 3.1,
      count24h: 40,
      maxMagnitude: 3.4,
      baselineDailyAvg: 13,
    }),
    true,
  );
  assert.equal(
    isCriticalActivity({
      zScore: 1.1,
      rateRatio: 1.2,
      count24h: 16,
      maxMagnitude: 4.5,
      baselineDailyAvg: 14,
    }),
    true,
  );
  assert.equal(
    isCriticalActivity({
      zScore: 3.7,
      rateRatio: 2.4,
      count24h: 13,
      maxMagnitude: 4.4,
      baselineDailyAvg: 2,
    }),
    false,
  );

  const now = Date.parse('2026-06-15T12:00:00Z');
  const lat = 39.24;
  const lon = 28.18;
  const catalog: EarthquakeEvent[] = [];
  for (let day = 2; day <= 29; day += 1) {
    for (let i = 0; i < 14; i += 1) {
      catalog.push(quake(`base-${day}-${i}`, lat, lon + i * 0.0001, 2.2, now - day * DAY - i * 1000));
    }
  }
  const recent = Array.from({ length: 30 }, (_, i) =>
    quake(`hot-${i}`, lat + (i % 4) * 0.01, lon, 2.6, now - i * 60_000),
  );
  const chronic = detectSwarms(recent, catalog, now, 75);
  assert.equal(chronic.length, 1);
  assert.notEqual(chronic[0].severity, 'KRİTİK');
  assert.ok(chronic[0].baselineDailyAvg >= 11);
  assert.ok(chronic[0].zScore >= 3.8);
  assert.ok(chronic[0].rateRatio < 3);

  const quietRecent = Array.from({ length: 8 }, (_, i) =>
    quake(`q-${i}`, 38.4, 27.1, 2.5, now - i * 60_000),
  );
  const quietCatalog = Array.from({ length: 6 }, (_, i) =>
    quake(`qc-${i}`, 38.4, 27.1, 2.1, now - (12 + i) * DAY),
  );
  const quiet = detectSwarms(quietRecent, quietCatalog, now, 75);
  assert.equal(quiet.length, 1);
  assert.equal(quiet[0].severity, 'KRİTİK');
});

test('M>=4 outside the cluster focus radius is not a follow-up hit', () => {
  resetSurgeVerificationForTests();
  const now = Date.parse('2026-06-20T09:00:00Z');
  const centerLat = 39.2;
  const centerLon = 28.2;
  const swarm = {
    id: 'swarm_test',
    regionName: 'Balıkesir Kümesi',
    province: 'Balıkesir',
    centerLat,
    centerLon,
    radiusKm: 40,
    clusterRadiusKm: 18,
    severity: 'KRİTİK',
    eventCount24h: 20,
    eventCount72h: 40,
    baselineDailyAvg: 4,
    rateRatio: 4.2,
    zScore: 5,
    maxMagnitude: 3.6,
    avgDepthKm: 8,
    bValueLocal: null,
    energyRatio: 2,
    detectedAt: '20.06.2026 12:00:00',
    summary: 'test',
    recentEvents: [],
  } satisfies SwarmAlert;

  const inside = quake('inside-m4', centerLat + 30 / 111, centerLon, 4.2, now + 2 * 60 * 60 * 1000);
  const outside = quake('outside-m4', centerLat + 50 / 111, centerLon, 4.0, now + 4 * 60 * 60 * 1000);
  inside.location = 'Küme içi';
  outside.location = 'Küme dışı';

  const result = syncCriticalSurgeVerification({
    swarms: [swarm],
    fullCatalog: [inside, outside],
    nowMs: now,
    radiusKm: 40,
  });

  assert.equal(result.criticalSurgeHits.length, 1);
  assert.equal(result.criticalSurgeHits[0].eventId, 'inside-m4');
  assert.ok(result.criticalSurgeHits[0].distanceKm < 40);
  assert.ok(result.criticalSurgeHits[0].distanceKm > 0);
  const message = formatSurgeHitMessage(result.criticalSurgeHits[0]);
  assert.match(message, /küme merkezine \d+(\.\d+)? km/);
  assert.doesNotMatch(message, /Küme dışı/);
});

test('M>=4 on day 6 still counts and day 8 does not', () => {
  fs.rmSync(path.join(tmp, 'surge-verification.json'), { force: true });
  resetSurgeVerificationForTests();
  const now = Date.parse('2026-06-20T09:00:00Z');
  const centerLat = 39.2;
  const centerLon = 28.2;
  const swarm = {
    id: 'swarm_window',
    regionName: 'Balıkesir Kümesi',
    province: 'Balıkesir',
    centerLat,
    centerLon,
    radiusKm: 75,
    clusterRadiusKm: 18,
    severity: 'KRİTİK',
    eventCount24h: 20,
    eventCount72h: 40,
    baselineDailyAvg: 4,
    rateRatio: 4.2,
    zScore: 5,
    maxMagnitude: 3.6,
    avgDepthKm: 8,
    bValueLocal: null,
    energyRatio: 2,
    detectedAt: '20.06.2026 12:00:00',
    summary: 'test',
    recentEvents: [],
  } satisfies SwarmAlert;

  syncCriticalSurgeVerification({
    swarms: [swarm],
    fullCatalog: [],
    nowMs: now,
    radiusKm: 75,
  });

  const day6 = quake('day6-m4', centerLat + 4 / 111, centerLon, 4.1, now + 6 * DAY);
  const within = syncCriticalSurgeVerification({
    swarms: [],
    fullCatalog: [day6],
    nowMs: now + 6 * DAY + 60_000,
    radiusKm: 75,
  });
  assert.equal(within.criticalSurgeHits.length, 1);
  assert.equal(within.criticalSurgeHits[0].eventId, 'day6-m4');

  fs.rmSync(path.join(tmp, 'surge-verification.json'), { force: true });
  resetSurgeVerificationForTests();
  syncCriticalSurgeVerification({
    swarms: [swarm],
    fullCatalog: [],
    nowMs: now,
    radiusKm: 75,
  });
  const day8 = quake('day8-m4', centerLat + 4 / 111, centerLon, 4.3, now + 8 * DAY);
  const outside = syncCriticalSurgeVerification({
    swarms: [],
    fullCatalog: [day8],
    nowMs: now + 8 * DAY + 60_000,
    radiusKm: 75,
  });
  assert.equal(outside.criticalSurgeHits.length, 0);
});

test('daily reminder is once per Istanbul day and only while stress rises', async () => {
  const morning = Date.parse('2026-06-16T07:00:00Z'); // 10:00 Europe/Istanbul
  const beforeWindow = Date.parse('2026-06-16T05:29:00Z'); // 08:29
  const atOpen = Date.parse('2026-06-16T05:30:00Z'); // 08:30
  const halfPastMidnight = Date.parse('2026-06-16T21:30:00Z'); // 00:30 next calendar day
  const justAfter = Date.parse('2026-06-16T21:31:00Z'); // 00:31
  const evening = Date.parse('2026-06-16T20:00:00Z'); // 23:00
  const afterMidnight = Date.parse('2026-06-16T21:15:00Z'); // 00:15 next calendar day

  assert.equal(shouldSendCriticalDailyReminder({
    criticalActive: true,
    stressRising: true,
    nowMs: beforeWindow,
    lastReminderDayKey: null,
  }), false);
  assert.equal(shouldSendCriticalDailyReminder({
    criticalActive: true,
    stressRising: true,
    nowMs: atOpen,
    lastReminderDayKey: null,
  }), true);
  assert.equal(shouldSendCriticalDailyReminder({
    criticalActive: true,
    stressRising: true,
    nowMs: halfPastMidnight,
    lastReminderDayKey: null,
  }), true);
  assert.equal(shouldSendCriticalDailyReminder({
    criticalActive: true,
    stressRising: true,
    nowMs: justAfter,
    lastReminderDayKey: null,
  }), false);
  assert.equal(criticalReminderDayKey(evening), criticalReminderDayKey(afterMidnight));
  assert.equal(shouldSendCriticalDailyReminder({
    criticalActive: true,
    stressRising: true,
    nowMs: afterMidnight,
    lastReminderDayKey: criticalReminderDayKey(evening),
  }), false);
  assert.equal(shouldSendCriticalDailyReminder({
    criticalActive: true,
    stressRising: false,
    nowMs: morning,
    lastReminderDayKey: null,
  }), false);

  resetNotificationCachesForTests();
  const stateFile = path.join(tmp, 'notification-state.json');
  fs.writeFileSync(
    stateFile,
    JSON.stringify({
      initialized: true,
      notifiedEventIds: [],
      notifiedSwarmKeys: ['swarm_live_KRİTİK'],
      notifiedHitIds: [],
      regionRiskSnapshots: {},
      alertHistory: [],
      lastCriticalReminderDayKey: null,
    }),
  );

  const swarm = {
    id: 'swarm_live',
    regionName: 'Test Kümesi',
    province: 'Balıkesir',
    centerLat: 39.2,
    centerLon: 28.2,
    radiusKm: 75,
    clusterRadiusKm: 18,
    severity: 'KRİTİK',
    eventCount24h: 20,
    eventCount72h: 40,
    baselineDailyAvg: 4,
    rateRatio: 4,
    zScore: 5,
    maxMagnitude: 3.8,
    avgDepthKm: 8,
    bValueLocal: null,
    energyRatio: 2,
    detectedAt: '16.06.2026 10:00:00',
    summary: 'test',
    recentEvents: [],
  } satisfies SwarmAlert;

  const forecast = {
    regionId: 'swarm_live',
    name: 'Test Kümesi',
    centerLat: 39.2,
    centerLon: 28.2,
    radiusKm: 75,
    riskScore: 80,
    riskLevel: 'KRİTİK',
    events24h: 20,
    maxMag30d: 4.2,
    staLtaRatio: 3,
    bValue: 0.8,
    trend: 'ARTIŞTA',
  } as RegionalForecast;

  const rising = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [swarm],
    regionalForecasts: [forecast],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: morning,
  });
  const reminders = rising.filter((item) => item.title.startsWith('Kritik Artış Sürüyor'));
  assert.equal(reminders.length, 1);
  assert.match(reminders[0].message, /Test Kümesi/);
  assert.match(reminders[0].message, /stres hâlâ yükseliyor/);

  const again = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [swarm],
    regionalForecasts: [forecast],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: morning + 60_000,
  });
  assert.equal(again.filter((item) => item.title.startsWith('Kritik Artış Sürüyor')).length, 1);

  const flat = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [swarm],
    regionalForecasts: [{ ...forecast, trend: 'STABİL' }],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: morning + DAY,
  });
  assert.equal(flat.filter((item) => item.title.startsWith('Kritik Artış Sürüyor')).length, 1);

  const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as {
    lastCriticalReminderDayKey: string;
  };
  assert.equal(persisted.lastCriticalReminderDayKey, criticalReminderDayKey(morning));
});

function policySwarm(partial: Partial<SwarmAlert>): SwarmAlert {
  return {
    id: 'swarm_policy',
    regionName: 'Politika Kümesi',
    province: 'Manisa',
    centerLat: 38.6,
    centerLon: 27.4,
    radiusKm: 40,
    clusterRadiusKm: 12,
    severity: 'KRİTİK',
    eventCount24h: 8,
    eventCount72h: 14,
    baselineDailyAvg: 5,
    rateRatio: 1.6,
    zScore: 4,
    maxMagnitude: 4,
    avgDepthKm: 8,
    bValueLocal: null,
    energyRatio: 1,
    detectedAt: '19.12.2026 10:00:00',
    summary: 'Son 24 saatte 8 deprem. Aktivite hızı normalin 1.6 katı, en büyük M 4.0.',
    recentEvents: [],
    ...partial,
  };
}

test('Aktivite Artışı is only the first KRİTİK swarm at least 1.5× baseline', async () => {
  const stateFile = path.join(tmp, 'notification-state.json');
  const now = Date.parse('2026-12-19T08:00:00Z');
  fs.writeFileSync(
    stateFile,
    JSON.stringify({
      initialized: true,
      notifiedEventIds: [],
      notifiedEventFingerprints: [],
      notifiedSwarmKeys: [],
      notifiedHitIds: [],
      regionRiskSnapshots: {},
      alertHistory: [],
      lastCriticalReminderDayKey: 'already-sent',
    }),
  );
  resetNotificationCachesForTests();

  const high = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [policySwarm({ id: 'swarm_high', severity: 'YÜKSEK', rateRatio: 2.4, regionName: 'Yüksek Kümesi' })],
    regionalForecasts: [],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: now,
  });
  assert.equal(high.filter((item) => item.title.startsWith('Aktivite Artışı')).length, 0);

  resetNotificationCachesForTests();
  const quiet = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [
      policySwarm({
        id: 'swarm_balikesir',
        rateRatio: 0.8,
        regionName: 'Balıkesir Kümesi',
        summary: 'Aktivite hızı normalin 0.8 katı, en büyük M 4.0.',
      }),
    ],
    regionalForecasts: [],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: now + 1000,
  });
  assert.equal(quiet.filter((item) => item.title.startsWith('Aktivite Artışı')).length, 0);

  resetNotificationCachesForTests();
  const barely = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [
      policySwarm({
        id: 'swarm_manisa_rate',
        rateRatio: 1.1,
        regionName: 'Manisa Kümesi',
        summary: 'Aktivite hızı normalin 1.1 katı, en büyük M 4.0.',
      }),
    ],
    regionalForecasts: [],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: now + 2000,
  });
  assert.equal(barely.filter((item) => item.title.startsWith('Aktivite Artışı')).length, 0);

  resetNotificationCachesForTests();
  const first = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [
      policySwarm({
        id: 'swarm_critical',
        eventCount24h: 13,
        rateRatio: 1.5,
        regionName: 'Kritik Kümesi',
      }),
    ],
    regionalForecasts: [],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: now + 3000,
  });
  const artis = first.filter((item) => item.title.startsWith('Aktivite Artışı'));
  assert.equal(artis.length, 1);
  assert.equal(artis[0].title, 'Aktivite Artışı (KRİTİK): Kritik Kümesi');

  resetNotificationCachesForTests();
  const ticked = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [
      policySwarm({
        id: 'swarm_critical',
        eventCount24h: 14,
        rateRatio: 1.7,
        regionName: 'Kritik Kümesi',
        summary: 'Son 24 saatte 14 deprem. Aktivite hızı normalin 1.7 katı, en büyük M 4.0.',
      }),
    ],
    regionalForecasts: [],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: now + 4000,
  });
  assert.equal(ticked.filter((item) => item.title.startsWith('Aktivite Artışı')).length, 1);
});
