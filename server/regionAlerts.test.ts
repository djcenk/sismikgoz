import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { EarthquakeEvent } from '../src/types/seismic.ts';
import { haversineKm } from './seismicService.ts';
import { resolveTurkishCity } from './turkishCities.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sismikgoz-regions-'));
process.env.SISMIKGOZ_DATA_DIR = tmp;

const { evaluateRegionAlerts, resetRegionAlertStoreForTests, savePushoverKeys, shouldNotifyRiskChange } =
  await import('./regionAlerts.ts');

function event(partial: Partial<EarthquakeEvent> & Pick<EarthquakeEvent, 'latitude' | 'longitude' | 'magnitude'>): EarthquakeEvent {
  return {
    id: partial.id ?? 'e1',
    source: 'AFAD',
    timestamp: partial.timestamp ?? Date.now(),
    isoDate: '2026-12-04T00:00:00.000Z',
    localTimeStr: '04.12.2026 03:00:00',
    latitude: partial.latitude,
    longitude: partial.longitude,
    depthKm: 10,
    magnitude: partial.magnitude,
    magnitudeType: 'ML',
    location: partial.location ?? 'Test',
    province: 'Ankara',
    energyJoules: 0,
  };
}

test('city match ignores case and diacritics', () => {
  assert.equal(resolveTurkishCity('İstanbul')?.name, 'İstanbul');
  assert.equal(resolveTurkishCity('istanbul')?.name, 'İstanbul');
  assert.equal(resolveTurkishCity('Istanbul')?.name, 'İstanbul');
  assert.equal(resolveTurkishCity('sanliurfa')?.name, 'Şanlıurfa');
  assert.equal(resolveTurkishCity('izmit')?.name, 'Kocaeli');
  assert.equal(resolveTurkishCity('Berlin'), null);
});

test('haversine inside and outside a city radius', () => {
  const ankara = resolveTurkishCity('Ankara');
  assert.ok(ankara);
  const near = { lat: ankara.lat + 0.05, lon: ankara.lon };
  const far = { lat: ankara.lat + 2, lon: ankara.lon };
  assert.ok(haversineKm(ankara.lat, ankara.lon, near.lat, near.lon) < 50);
  assert.ok(haversineKm(ankara.lat, ankara.lon, far.lat, far.lon) > 50);
});

describe('stored regions', { concurrency: false }, () => {
test('notify only when the risk level changes', async () => {
  resetRegionAlertStoreForTests();
  savePushoverKeys('test-token', 'test-user');
  const storeFile = path.join(tmp, 'region-alerts.json');
  const raw = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  raw.regions = [
    {
      id: 'ankara',
      city: 'Ankara',
      radiusKm: 50,
      latitude: 39.9334,
      longitude: 32.8597,
      lastNotifiedLevel: null,
    },
  ];
  fs.writeFileSync(storeFile, JSON.stringify(raw));
  resetRegionAlertStoreForTests();

  const now = Date.now();
  const inside = Array.from({ length: 12 }, (_, i) =>
    event({
      id: `in-${i}`,
      latitude: 39.94,
      longitude: 32.86,
      magnitude: 5.2,
      timestamp: now - i * 60_000,
      location: 'Ankara merkez',
    }),
  );
  const sent: string[] = [];
  const send = async (_token: string, _user: string, message: string) => {
    sent.push(message);
  };

  const first = await evaluateRegionAlerts({
    events: inside,
    swarms: [],
    windowDays: 30,
    nowMs: now,
    send,
  });
  assert.deepEqual(first, []);

  const dropped = await evaluateRegionAlerts({
    events: [],
    swarms: [],
    windowDays: 30,
    nowMs: now,
    send,
  });
  assert.equal(dropped.length, 1);
  assert.match(dropped[0], /Ankara \(50 km\)/);
  assert.match(dropped[0], /→ DÜŞÜK/);

  const steady = await evaluateRegionAlerts({
    events: [],
    swarms: [],
    windowDays: 30,
    nowMs: now,
    send,
  });
  assert.deepEqual(steady, []);
  assert.equal(sent.length, 1);

  assert.equal(shouldNotifyRiskChange(null, 'DÜŞÜK'), false);
  assert.equal(shouldNotifyRiskChange('DÜŞÜK', 'DÜŞÜK'), false);
  assert.equal(shouldNotifyRiskChange('DÜŞÜK', 'YÜKSEK'), true);
});

test('empty pushover keys skip the HTTP call', async () => {
  resetRegionAlertStoreForTests();
  savePushoverKeys('', '');
  const storeFile = path.join(tmp, 'region-alerts.json');
  const raw = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  raw.regions = [
    {
      id: 'ankara',
      city: 'Ankara',
      radiusKm: 50,
      latitude: 39.9334,
      longitude: 32.8597,
      lastNotifiedLevel: 'DÜŞÜK',
    },
  ];
  fs.writeFileSync(storeFile, JSON.stringify(raw));
  resetRegionAlertStoreForTests();

  let calls = 0;
  const now = Date.now();
  const inside = Array.from({ length: 12 }, (_, i) =>
    event({
      id: `up-${i}`,
      latitude: 39.94,
      longitude: 32.86,
      magnitude: 5.2,
      timestamp: now - i * 60_000,
    }),
  );
  const sent = await evaluateRegionAlerts({
    events: inside,
    swarms: [],
    windowDays: 30,
    nowMs: now,
    send: async () => {
      calls += 1;
    },
  });
  assert.deepEqual(sent, []);
  assert.equal(calls, 0);
});
});
