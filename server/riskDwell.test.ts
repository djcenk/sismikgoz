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

test('risk rise dwells 5 minutes and a 3-minute flap sends nothing', async () => {
  const stateFile = path.join(tmp, 'notification-state.json');
  const baseline = {
    score: 50,
    level: 'ORTA',
    updatedAtMs: t0 - MINUTE,
    name: 'placeholder',
  };
  fs.writeFileSync(
    stateFile,
    JSON.stringify({
      initialized: true,
      notifiedEventIds: [],
      notifiedEventFingerprints: [],
      notifiedSwarmKeys: [],
      notifiedHitIds: [],
      regionRiskSnapshots: {
        reg_flap: { ...baseline, name: 'Aydın flap (80 km)' },
        reg_hold: { ...baseline, name: 'Aydın hold (80 km)' },
      },
      alertHistory: [],
      lastCriticalReminderDayKey: null,
    }),
  );
  resetNotificationCachesForTests();

  const crossed = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [
      forecast('flap', 'Aydın flap', 64, 'YÜKSEK'),
      forecast('hold', 'Aydın hold', 64, 'YÜKSEK'),
    ],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0,
  });
  assert.equal(riskAlerts(crossed).length, 0);

  const armed = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as {
    regionRiskSnapshots: Record<string, { score: number; level: string; pendingRiskChange?: { direction: string; sinceMs: number } }>;
  };
  assert.equal(armed.regionRiskSnapshots.reg_flap.score, 50);
  assert.equal(armed.regionRiskSnapshots.reg_flap.level, 'ORTA');
  assert.equal(armed.regionRiskSnapshots.reg_flap.pendingRiskChange?.direction, 'up');
  assert.equal(armed.regionRiskSnapshots.reg_flap.pendingRiskChange?.sinceMs, t0);
  assert.equal(armed.regionRiskSnapshots.reg_hold.pendingRiskChange?.sinceMs, t0);

  resetNotificationCachesForTests();
  const reversed = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [
      forecast('flap', 'Aydın flap', 50, 'ORTA'),
      forecast('hold', 'Aydın hold', 64, 'YÜKSEK'),
    ],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0 + 3 * MINUTE,
  });
  assert.equal(riskAlerts(reversed).length, 0);

  const afterFlap = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as {
    regionRiskSnapshots: Record<string, { pendingRiskChange?: { sinceMs: number } }>;
  };
  assert.equal(afterFlap.regionRiskSnapshots.reg_flap.pendingRiskChange, undefined);
  assert.equal(afterFlap.regionRiskSnapshots.reg_hold.pendingRiskChange?.sinceMs, t0);

  resetNotificationCachesForTests();
  const held = await evaluateAndDispatchNotifications({
    events: [],
    swarms: [],
    regionalForecasts: [
      forecast('flap', 'Aydın flap', 50, 'ORTA'),
      forecast('hold', 'Aydın hold', 64, 'YÜKSEK'),
    ],
    criticalSurgeHits: [],
    windowDays: 30,
    nowMs: t0 + 5 * MINUTE,
  });
  const sent = riskAlerts(held);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, '▲ Risk Arttı: Aydın hold (80 km)');
});
