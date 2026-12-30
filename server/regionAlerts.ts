import fs from 'fs';
import path from 'path';
import type { EarthquakeEvent, RiskLevel, SwarmAlert } from '../src/types/seismic.ts';
import { resolveDataDir } from './dataDir.ts';
import { assessCircleRisk } from './forecastEngine.ts';
import { resolveTurkishCity, UNKNOWN_CITY_MESSAGE } from './turkishCities.ts';

export interface WatchedRegion {
  id: string;
  city: string;
  radiusKm: number;
  latitude: number;
  longitude: number;
  lastNotifiedLevel: RiskLevel | null;
}

interface RegionAlertStore {
  pushoverAppToken: string;
  pushoverUserKey: string;
  regions: WatchedRegion[];
}

export interface RegionAlertPublic {
  pushoverConfigured: boolean;
  pushoverAppToken: string;
  pushoverUserKey: string;
  regions: Array<{
    id: string;
    city: string;
    radiusKm: number;
    latitude: number;
    longitude: number;
    lastNotifiedLevel: RiskLevel | null;
  }>;
}

const PUSHOVER_URL = 'https://api.pushover.net/1/messages.json';

let memoryStore: RegionAlertStore | null = null;
let missingKeyWarningLogged = false;

function dataDir(): string {
  return resolveDataDir();
}

function storePath(): string {
  return path.join(dataDir(), 'region-alerts.json');
}

function emptyStore(): RegionAlertStore {
  return { pushoverAppToken: '', pushoverUserKey: '', regions: [] };
}

function ensureDataDir() {
  const dir = dataDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

export function resetRegionAlertStoreForTests() {
  memoryStore = null;
  missingKeyWarningLogged = false;
}

function loadStore(): RegionAlertStore {
  if (memoryStore) return memoryStore;
  try {
    const file = storePath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<RegionAlertStore>;
      memoryStore = {
        pushoverAppToken: typeof parsed.pushoverAppToken === 'string' ? parsed.pushoverAppToken : '',
        pushoverUserKey: typeof parsed.pushoverUserKey === 'string' ? parsed.pushoverUserKey : '',
        regions: Array.isArray(parsed.regions)
          ? parsed.regions.filter(isRegion).map((region) => ({
              ...region,
              radiusKm: Math.min(40, Math.max(5, Math.round(region.radiusKm))),
            }))
          : [],
      };
      return memoryStore;
    }
  } catch (err) {
    console.warn('Bölge bildirim deposu okunamadı, sıfırdan başlatılıyor:', err);
  }
  memoryStore = emptyStore();
  return memoryStore;
}

function isRegion(value: unknown): value is WatchedRegion {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<WatchedRegion>;
  return (
    typeof row.id === 'string' &&
    typeof row.city === 'string' &&
    typeof row.radiusKm === 'number' &&
    typeof row.latitude === 'number' &&
    typeof row.longitude === 'number'
  );
}

function persistStore(store: RegionAlertStore) {
  memoryStore = store;
  try {
    ensureDataDir();
    fs.writeFileSync(storePath(), JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.error('Bölge bildirim kaydı diske yazılamadı:', err);
  }
}

export function getRegionAlertSettings(): RegionAlertPublic {
  const store = loadStore();
  return {
    pushoverConfigured: Boolean(store.pushoverAppToken && store.pushoverUserKey),
    pushoverAppToken: store.pushoverAppToken,
    pushoverUserKey: store.pushoverUserKey,
    regions: store.regions.map((region) => ({
      id: region.id,
      city: region.city,
      radiusKm: region.radiusKm,
      latitude: region.latitude,
      longitude: region.longitude,
      lastNotifiedLevel: region.lastNotifiedLevel ?? null,
    })),
  };
}

export function savePushoverKeys(appToken: string, userKey: string) {
  const store = loadStore();
  store.pushoverAppToken = appToken.trim();
  store.pushoverUserKey = userKey.trim();
  if (store.pushoverAppToken && store.pushoverUserKey) missingKeyWarningLogged = false;
  persistStore(store);
}

export function addWatchedRegion(cityInput: string, radiusKm: number): WatchedRegion {
  const city = resolveTurkishCity(cityInput);
  if (!city) {
    const error = new Error(UNKNOWN_CITY_MESSAGE);
    (error as Error & { status?: number }).status = 400;
    throw error;
  }
  if (!Number.isFinite(radiusKm) || radiusKm < 5 || radiusKm > 40) {
    const error = new Error('Yarıçap 5 ile 40 km arasında olmalıdır.');
    (error as Error & { status?: number }).status = 400;
    throw error;
  }
  const store = loadStore();
  const rounded = Math.round(radiusKm);
  const existing = store.regions.find(
    (region) => region.city === city.name && region.radiusKm === rounded,
  );
  if (existing) return existing;
  const created: WatchedRegion = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    city: city.name,
    radiusKm: rounded,
    latitude: city.lat,
    longitude: city.lon,
    lastNotifiedLevel: null,
  };
  store.regions.push(created);
  persistStore(store);
  return created;
}

export function removeWatchedRegion(id: string): boolean {
  const store = loadStore();
  const next = store.regions.filter((region) => region.id !== id);
  if (next.length === store.regions.length) return false;
  store.regions = next;
  persistStore(store);
  return true;
}

export function shouldNotifyRiskChange(
  previous: RiskLevel | null,
  next: RiskLevel,
): boolean {
  return previous !== null && previous !== next;
}

function buildMessage(
  region: WatchedRegion,
  previous: RiskLevel,
  next: RiskLevel,
  trigger: EarthquakeEvent | null,
): string {
  const change = `${region.city} (${region.radiusKm} km): risk seviyesi ${previous} → ${next}.`;
  if (!trigger) return change;
  return `${change} Tetikleyen: M ${trigger.magnitude.toFixed(1)} ${trigger.location} (${trigger.localTimeStr}).`;
}

async function postPushover(token: string, user: string, message: string): Promise<void> {
  const body = new URLSearchParams({
    token,
    user,
    title: 'SismikGöz bölge riski',
    message,
  });
  const response = await fetch(PUSHOVER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Pushover yanıtı ${response.status}: ${detail.slice(0, 180)}`);
  }
}

export async function evaluateRegionAlerts(input: {
  events: EarthquakeEvent[];
  swarms: SwarmAlert[];
  windowDays: number;
  nowMs: number;
  send?: (token: string, user: string, message: string) => Promise<void>;
}): Promise<string[]> {
  const store = loadStore();
  if (store.regions.length === 0) return [];

  const token = store.pushoverAppToken.trim();
  const user = store.pushoverUserKey.trim();
  const keysReady = Boolean(token && user);
  if (!keysReady && !missingKeyWarningLogged) {
    console.warn(
      'Pushover anahtarı kayıtlı değil; bölge bildirimi gönderilmedi. Anahtarları bildirim ayarlarından kaydedin.',
    );
    missingKeyWarningLogged = true;
  }

  const sent: string[] = [];
  let changed = false;
  for (const region of store.regions) {
    const assessed = assessCircleRisk(
      input.events,
      input.swarms,
      region.latitude,
      region.longitude,
      region.radiusKm,
      input.windowDays,
      input.nowMs,
    );
    const previous = region.lastNotifiedLevel ?? null;
    if (previous === null) {
      region.lastNotifiedLevel = assessed.riskLevel;
      changed = true;
      continue;
    }
    if (!shouldNotifyRiskChange(previous, assessed.riskLevel)) continue;
    if (!keysReady) continue;

    const message = buildMessage(region, previous, assessed.riskLevel, assessed.trigger);
    try {
      await (input.send ?? postPushover)(token, user, message);
      region.lastNotifiedLevel = assessed.riskLevel;
      changed = true;
      sent.push(message);
    } catch (err) {
      console.warn(`Pushover bildirimi gönderilemedi (${region.city}):`, err);
    }
  }

  if (changed) persistStore(store);
  return sent;
}
