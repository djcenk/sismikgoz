import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { RegionalForecast } from '../src/types/seismic.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sismikgoz-dwell-'));
process.env.SISMIKGOZ_DATA_DIR = tmp;

const { evaluateAndDispatchNotifications, resetNotificationCachesForTests } = await import(
  './notificationService.ts'
);

const MINUTE = 60 * 1000;
const t0 = Date.parse('2026-12-18T18:05:00Z');

function forecast(regionId: string, name: string, riskScore: number, riskLevel: RegionalForecast['riskLevel']): RegionalForecast {
  return {
    regionId,
    name,
    centerLat: 37.84,
    centerLon: 27.84,
    radiusKm: 40,
    riskScore,
    riskLevel,
    events24h: 9,
    maxMag30d: 4.1,
    staLtaRatio: 4.5,
    bValue: 0.9,
    trend: 'ARTIŞTA',
  } as RegionalForecast;
}

function riskAlerts(history: { type: string; title: string }[]) {
  return history.filter((item) => item.type === 'RISK_INCREASE' || item.type === 'RISK_DECREASE');
}

function writeState(regionRiskSnapshots: Record<string, unknown>) {
  fs.writeFileSync(
    path.join(tmp, 'notification-state.json'),
    JSON.stringify({
      initialized: true,
      notifiedEventIds: [],
      notifiedEventFingerprints: [],
      notifiedSwarmKeys: [],
      notifiedHitIds: [],
      regionRiskSnapshots,
      alertHistory: [],
      lastCriticalReminderDayKey: null,
    }),
  );
  resetNotificationCachesForTests();
}

function ortaSnapshot(name: string, extra: Record<string, unknown> = {}) {
  return {
    score: 46,
    level: 'ORTA',
    updatedAtMs: t0 - 180 * MINUTE,
    name,
    ...extra,
  };
}

test('3-minute Aydın flap sends nothing', async () => {
  writeState({
    reg_flap: {
      score: 50,
      level: 'ORTA',
      updatedAtMs: t0 - MINUTE,
      name: 'Aydın flap (80 km)',
    },
  });

  const crossed = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('flap', 'Aydın flap', 64, 'YÜKSEK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0,
  });
  assert.equal(riskAlerts(crossed).length, 0);

  resetNotificationCachesForTests();
  const reversed = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('flap', 'Aydın flap', 50, 'ORTA')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0 + 3 * MINUTE,
  });
  assert.equal(riskAlerts(reversed).length, 0);

  const afterFlap = JSON.parse(fs.readFileSync(path.join(tmp, 'notification-state.json'), 'utf8')) as {
    regionRiskSnapshots: Record<string, { score: number; level: string; pendingRiskChange?: unknown; history?: { ts: number; score: number; level: string }[] }>;
  };
  assert.equal(afterFlap.regionRiskSnapshots.reg_flap.pendingRiskChange, undefined);
  assert.equal(afterFlap.regionRiskSnapshots.reg_flap.score, 50);
  assert.ok((afterFlap.regionRiskSnapshots.reg_flap.history?.length ?? 0) >= 2);

  resetNotificationCachesForTests();
  const later = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('flap', 'Aydın flap', 50, 'ORTA')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0 + 30 * MINUTE,
  });
  assert.equal(riskAlerts(later).length, 0);
});

test('a boundary that is gone within 2 hours sends nothing', async () => {
  const history = [];
  for (let ago = 170; ago >= 10; ago -= 10) {
    history.push({ ts: t0 - ago * MINUTE, score: 46, level: 'ORTA' });
  }
  writeState({
    reg_brief: {
      ...ortaSnapshot('Ege brief (80 km)'),
      history,
    },
  });

  const crossed = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('brief', 'Ege brief', 53, 'YÜKSEK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0,
  });
  assert.equal(riskAlerts(crossed).length, 0);

  resetNotificationCachesForTests();
  const back = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('brief', 'Ege brief', 46, 'ORTA')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0 + 20 * MINUTE,
  });
  assert.equal(riskAlerts(back).length, 0);

  resetNotificationCachesForTests();
  const later = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('brief', 'Ege brief', 46, 'ORTA')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0 + 130 * MINUTE,
  });
  assert.equal(riskAlerts(later).length, 0);
});

test('a non-critical boundary stable 30 minutes does not notify', async () => {
  const history = [];
  for (let ago = 170; ago >= 40; ago -= 10) {
    history.push({ ts: t0 - ago * MINUTE, score: 46, level: 'ORTA' });
  }
  writeState({
    reg_hold: {
      ...ortaSnapshot('Ege hold (80 km)'),
      history,
    },
  });

  const armed = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('hold', 'Ege hold', 53, 'YÜKSEK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0,
  });
  assert.equal(riskAlerts(armed).length, 0);

  resetNotificationCachesForTests();
  const tooSoon = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('hold', 'Ege hold', 53, 'YÜKSEK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0 + 29 * MINUTE,
  });
  assert.equal(riskAlerts(tooSoon).length, 0);

  resetNotificationCachesForTests();
  const sent = riskAlerts(
    await evaluateAndDispatchNotifications({
      events: [],
      swarms: [],
      regionalForecasts: [forecast('hold', 'Ege hold', 53, 'YÜKSEK')],
      criticalSurgeHits: [],
      windowDays: 30,
      nowMs: t0 + 30 * MINUTE,
    }),
  );
  assert.equal(sent.length, 0);

  resetNotificationCachesForTests();
  const again = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('hold', 'Ege hold', 53, 'YÜKSEK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0 + 40 * MINUTE,
  });
  assert.equal(riskAlerts(again).length, 0);
});

test('a non-critical large jump stable 30 minutes does not notify', async () => {
  writeState({
    reg_jump: {
      score: 50,
      level: 'ORTA',
      updatedAtMs: t0 - MINUTE,
      name: 'Aydın jump (80 km)',
    },
  });

  const crossed = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('jump', 'Aydın jump', 64, 'YÜKSEK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0,
  });
  assert.equal(riskAlerts(crossed).length, 0);

  resetNotificationCachesForTests();
  const early = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('jump', 'Aydın jump', 64, 'YÜKSEK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0 + 29 * MINUTE,
  });
  assert.equal(riskAlerts(early).length, 0);

  resetNotificationCachesForTests();
  const sent = riskAlerts(
    await evaluateAndDispatchNotifications({
      events: [],
      swarms: [],
      regionalForecasts: [forecast('jump', 'Aydın jump', 64, 'YÜKSEK')],
      criticalSurgeHits: [],
      windowDays: 30,
      nowMs: t0 + 30 * MINUTE,
    }),
  );
  assert.equal(sent.length, 0);
});

test('İstanbul DÜŞÜK to ORTA does not notify', async () => {
  writeState({
    reg_ist: {
      score: 21,
      level: 'DÜŞÜK',
      updatedAtMs: t0 - MINUTE,
      name: 'İstanbul (80 km)',
    },
  });
  const armed = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('ist', 'İstanbul', 49, 'ORTA')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0,
  });
  assert.equal(riskAlerts(armed).length, 0);
  resetNotificationCachesForTests();
  const sent = riskAlerts(
    await evaluateAndDispatchNotifications({
      events: [],
      swarms: [],
      regionalForecasts: [forecast('ist', 'İstanbul', 49, 'ORTA')],
      criticalSurgeHits: [],
      windowDays: 30,
      nowMs: t0 + 30 * MINUTE,
    }),
  );
  assert.equal(sent.length, 0);
});

test('Aydın ORTA to YÜKSEK does not notify', async () => {
  writeState({
    reg_aydin: {
      score: 50,
      level: 'ORTA',
      updatedAtMs: t0 - MINUTE,
      name: 'Aydın (80 km)',
    },
  });
  const early = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('aydin', 'Aydın', 64, 'YÜKSEK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0,
  });
  assert.equal(riskAlerts(early).length, 0);
  resetNotificationCachesForTests();
  const sent = riskAlerts(
    await evaluateAndDispatchNotifications({
      events: [],
      swarms: [],
      regionalForecasts: [forecast('aydin', 'Aydın', 64, 'YÜKSEK')],
      criticalSurgeHits: [],
      windowDays: 30,
      nowMs: t0 + 30 * MINUTE,
    }),
  );
  assert.equal(sent.length, 0);
});

test('Manisa YÜKSEK to KRİTİK notifies after 30 minutes without a 2-hour lookback', async () => {
  writeState({
    reg_manisa: {
      score: 66,
      level: 'YÜKSEK',
      updatedAtMs: t0 - MINUTE,
      name: 'Manisa (80 km)',
    },
  });

  const armed = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('manisa', 'Manisa', 79, 'KRİTİK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0,
  });
  assert.equal(riskAlerts(armed).length, 0);

  resetNotificationCachesForTests();
  const early = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('manisa', 'Manisa', 79, 'KRİTİK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0 + 29 * MINUTE,
  });
  assert.equal(riskAlerts(early).length, 0);

  resetNotificationCachesForTests();
  const sent = riskAlerts(
    await evaluateAndDispatchNotifications({
      events: [],
      swarms: [],
      regionalForecasts: [forecast('manisa', 'Manisa', 79, 'KRİTİK')],
      criticalSurgeHits: [],
      windowDays: 30,
      nowMs: t0 + 30 * MINUTE,
    }),
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, '▲ Risk Arttı: Manisa (80 km)');
  assert.equal(sent[0].type, 'RISK_INCREASE');
});

test('a confirmed risk fall updates state and creates no notification', async () => {
  writeState({
    reg_fall: {
      score: 80,
      level: 'KRİTİK',
      updatedAtMs: t0 - 180 * MINUTE,
      name: 'Ege fall (80 km)',
      history: [{ ts: t0 - 180 * MINUTE, score: 80, level: 'KRİTİK' }],
    },
  });

  const armed = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('fall', 'Ege fall', 60, 'YÜKSEK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0,
  });
  assert.equal(riskAlerts(armed).length, 0);

  resetNotificationCachesForTests();
  const settled = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [forecast('fall', 'Ege fall', 60, 'YÜKSEK')],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0 + 30 * MINUTE,
  });
  assert.equal(settled.filter((item) => item.type === 'RISK_DECREASE' || item.title.includes('Risk Azaldı')).length, 0);

  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'notification-state.json'), 'utf8')) as {
    regionRiskSnapshots: Record<string, { score: number; level: string }>;
    alertHistory: { type: string; title: string }[];
  };
  assert.equal(saved.regionRiskSnapshots.reg_fall.level, 'YÜKSEK');
  assert.equal(saved.regionRiskSnapshots.reg_fall.score, 60);
  assert.equal(saved.alertHistory.filter((item) => item.type === 'RISK_DECREASE').length, 0);
});
