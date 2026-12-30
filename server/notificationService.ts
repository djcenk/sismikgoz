import fs from 'fs';
import path from 'path';
import { TURKISH_CITY_COORDS } from '../src/data/turkeyFaults.ts';
import type {
  AlertSeverity,
  AppNotification,
  CriticalSurgeHitLog,
  EarthquakeEvent,
  NotificationSettings,
  NotificationSettingsSavePayload,
  RegionalForecast,
  RegionWatchRule,
  RiskLevel,
  SwarmAlert,
} from '../src/types/seismic.ts';
import {
  criticalReminderDayKey,
  formatSurgeHitMessage,
  shouldSendCriticalDailyReminder,
} from './criticalRules.ts';
import { resolveDataDir } from './dataDir.ts';
import { CLUSTER_FOCUS_DIAMETER_KM } from './clusterFocus.ts';
import { estimateGutenbergRichter } from './forecastEngine.ts';
import { formatIstanbulTime, haversineKm } from './seismicService.ts';

function settingsPath() {
  return path.join(resolveDataDir(), 'notification-settings.json');
}

function statePath() {
  return path.join(resolveDataDir(), 'notification-state.json');
}

function regionAlertsPath() {
  return path.join(resolveDataDir(), 'region-alerts.json');
}

function readRegionPushoverKeys(): { appToken: string; userKey: string } {
  try {
    const file = regionAlertsPath();
    if (!fs.existsSync(file)) return { appToken: '', userKey: '' };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      pushoverAppToken?: unknown;
      pushoverUserKey?: unknown;
    };
    return {
      appToken: typeof parsed.pushoverAppToken === 'string' ? parsed.pushoverAppToken : '',
      userKey: typeof parsed.pushoverUserKey === 'string' ? parsed.pushoverUserKey : '',
    };
  } catch {
    return { appToken: '', userKey: '' };
  }
}

function writeRegionPushoverKeys(appToken: string, userKey: string) {
  const file = regionAlertsPath();
  let parsed: Record<string, unknown> = {
    pushoverAppToken: '',
    pushoverUserKey: '',
    regions: [],
  };
  try {
    if (fs.existsSync(file)) {
      const existing = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
      if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
        parsed = existing as Record<string, unknown>;
      }
    }
  } catch {
    // Keep a fresh store if the current file is unreadable.
  }
  parsed.pushoverAppToken = appToken;
  parsed.pushoverUserKey = userKey;
  if (!Array.isArray(parsed.regions)) parsed.regions = [];
  ensureDataDir();
  fs.writeFileSync(file, JSON.stringify(parsed, null, 2), 'utf8');
}

interface StoredNotificationSettings {
  browserEnabled: boolean;
  soundEnabled: boolean;
  minMagnitude: number;
  swarmAlertsEnabled: boolean;
  riskChangeAlertsEnabled: boolean;
  pushoverEnabled: boolean;
  pushoverUserKey: string;
  pushoverAppToken: string;
  watchedProvinces: string[];
  regionWatches: RegionWatchRule[];
  lastPushoverStatus: {
    ok: boolean;
    message: string;
    at: string;
  } | null;
}

interface PendingRiskChange {
  direction: 'up' | 'down';
  sinceMs: number;
}

interface RiskSample {
  ts: number;
  score: number;
  level: RiskLevel;
}

interface RegionRiskSnapshot {
  score: number;
  level: RiskLevel;
  updatedAtMs: number;
  name: string;
  /** Set when a Risk Arttı / Risk Azaldı crossing is seen; cleared if it reverses before the dwell. */
  pendingRiskChange?: PendingRiskChange;
  /** Recent score/level samples so a boundary can be compared with ~2 hours ago across restarts. */
  history?: RiskSample[];
}

/** Same-direction hold before either a large jump or a boundary crossing may notify. */
const RISK_DIRECTION_DWELL_MS = 30 * 60 * 1000;
/** Aktivite Artışı only when the printed swarm rate is clearly above its baseline. */
const SWARM_NOTIFY_MIN_RATE_RATIO = 1.5;
/** Boundary crossings also have to still differ from the level this far in the past. */
const RISK_BOUNDARY_LOOKBACK_MS = 120 * 60 * 1000;
const RISK_HISTORY_RETENTION_MS = 3 * 60 * 60 * 1000;
const RISK_HISTORY_HEARTBEAT_MS = 10 * 60 * 1000;

interface NotifiedEventFingerprint {
  id: string;
  altIds: string[];
  timestamp: number;
  lat: number;
  lon: number;
  mag: number;
}

interface StoredNotificationState {
  initialized: boolean;
  notifiedEventIds: string[];
  notifiedEventFingerprints: NotifiedEventFingerprint[];
  notifiedSwarmKeys: string[];
  notifiedHitIds: string[];
  regionRiskSnapshots: Record<string, RegionRiskSnapshot>;
  alertHistory: AppNotification[];
  lastCriticalReminderDayKey: string | null;
}

const DEFAULT_STORED_SETTINGS: StoredNotificationSettings = {
  browserEnabled: false,
  soundEnabled: true,
  minMagnitude: 3.5,
  swarmAlertsEnabled: true,
  riskChangeAlertsEnabled: true,
  pushoverEnabled: false,
  pushoverUserKey: '',
  pushoverAppToken: '',
  watchedProvinces: [],
  regionWatches: [],
  lastPushoverStatus: null,
};

const DEFAULT_STATE: StoredNotificationState = {
  initialized: false,
  notifiedEventIds: [],
  notifiedEventFingerprints: [],
  notifiedSwarmKeys: [],
  notifiedHitIds: [],
  regionRiskSnapshots: {},
  alertHistory: [],
  lastCriticalReminderDayKey: null,
};

let cachedSettings: StoredNotificationSettings | null = null;
let cachedState: StoredNotificationState | null = null;
let evalQueue: Promise<unknown> = Promise.resolve();

function ensureDataDir() {
  const dir = resolveDataDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function loadSettings(): StoredNotificationSettings {
  if (cachedSettings) return cachedSettings;
  try {
    const settingsFile = settingsPath();
    if (fs.existsSync(settingsFile)) {
      const raw = fs.readFileSync(settingsFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredNotificationSettings>;
      cachedSettings = {
        ...DEFAULT_STORED_SETTINGS,
        ...parsed,
        watchedProvinces: Array.isArray(parsed.watchedProvinces) ? parsed.watchedProvinces : [],
        regionWatches: Array.isArray(parsed.regionWatches)
          ? parsed.regionWatches.map((watch) => ({
              ...watch,
              diameterKm: Math.min(
                CLUSTER_FOCUS_DIAMETER_KM,
                Math.max(40, Math.round(Number(watch.diameterKm) || CLUSTER_FOCUS_DIAMETER_KM)),
              ),
            }))
          : [],
      };
      return cachedSettings;
    }
  } catch (err) {
    console.warn('Bildirim ayarları dosyası okunamadı, varsayılanlara dönüldü:', err);
  }
  cachedSettings = { ...DEFAULT_STORED_SETTINGS };
  return cachedSettings;
}

function persistSettings(settings: StoredNotificationSettings) {
  cachedSettings = settings;
  try {
    ensureDataDir();
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), 'utf8');
  } catch (err) {
    console.error('Bildirim ayarları diske yazılamadı:', err);
  }
}

function loadState(): StoredNotificationState {
  if (cachedState) return cachedState;
  try {
    const stateFile = statePath();
    if (fs.existsSync(stateFile)) {
      const raw = fs.readFileSync(stateFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredNotificationState>;
      const alertHistory = Array.isArray(parsed.alertHistory) ? parsed.alertHistory : [];
      const fingerprints = Array.isArray(parsed.notifiedEventFingerprints)
        ? parsed.notifiedEventFingerprints
        : [];
      cachedState = {
        initialized: Boolean(parsed.initialized),
        notifiedEventIds: Array.isArray(parsed.notifiedEventIds) ? parsed.notifiedEventIds : [],
        notifiedEventFingerprints: fingerprints,
        notifiedSwarmKeys: Array.isArray(parsed.notifiedSwarmKeys) ? parsed.notifiedSwarmKeys : [],
        notifiedHitIds: Array.isArray(parsed.notifiedHitIds) ? parsed.notifiedHitIds : [],
        regionRiskSnapshots:
          parsed.regionRiskSnapshots && typeof parsed.regionRiskSnapshots === 'object'
            ? parsed.regionRiskSnapshots
            : {},
        alertHistory,
        lastCriticalReminderDayKey:
          typeof parsed.lastCriticalReminderDayKey === 'string'
            ? parsed.lastCriticalReminderDayKey
            : null,
      };
      return cachedState;
    }
  } catch (err) {
    console.warn('Bildirim durum deposu okunamadı:', err);
  }
  cachedState = { ...DEFAULT_STATE };
  return cachedState;
}

function persistState(state: StoredNotificationState) {
  cachedState = state;
  try {
    ensureDataDir();
    fs.writeFileSync(statePath(), JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.error('Bildirim durum deposu diske yazılamadı:', err);
  }
}

function maskSecret(secret: string): string | null {
  const trimmed = secret.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(12, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

function resolvePushoverCredentials(settings: StoredNotificationSettings): {
  userKey: string;
  appToken: string;
  fromEnv: boolean;
} {
  const envUser = (process.env.PUSHOVER_USER_KEY || '').trim();
  const envToken = (process.env.PUSHOVER_API_TOKEN || '').trim();
  const regionKeys = readRegionPushoverKeys();
  const storedUser = (settings.pushoverUserKey || '').trim() || regionKeys.userKey.trim();
  const storedToken = (settings.pushoverAppToken || '').trim() || regionKeys.appToken.trim();

  return {
    userKey: storedUser || envUser,
    appToken: storedToken || envToken,
    fromEnv: Boolean((!storedUser && envUser) || (!storedToken && envToken)),
  };
}

export function getPublicNotificationSettings(): NotificationSettings {
  const s = loadSettings();
  const state = loadState();
  const creds = resolvePushoverCredentials(s);

  const hydratedWatches = s.regionWatches.map((w) => {
    const snap = state.regionRiskSnapshots[`watch_${w.id}`];
    return snap
      ? { ...w, lastRiskScore: snap.score, lastRiskLevel: snap.level }
      : w;
  });

  return {
    browserEnabled: s.browserEnabled,
    soundEnabled: s.soundEnabled,
    minMagnitude: s.minMagnitude,
    swarmAlertsEnabled: s.swarmAlertsEnabled,
    riskChangeAlertsEnabled: s.riskChangeAlertsEnabled,
    pushoverEnabled: s.pushoverEnabled,
    watchedProvinces: s.watchedProvinces,
    regionWatches: hydratedWatches,
    hasPushoverUserKey: Boolean(creds.userKey),
    hasPushoverAppToken: Boolean(creds.appToken),
    pushoverUserKeyMasked: maskSecret(creds.userKey),
    pushoverAppTokenMasked: maskSecret(creds.appToken),
    usingEnvPushover: creds.fromEnv,
    lastPushoverStatus: s.lastPushoverStatus,
  };
}

function sanitizeRegionWatches(rawList: unknown): RegionWatchRule[] {
  if (!Array.isArray(rawList)) return [];
  const cityLookup = new Map(
    TURKISH_CITY_COORDS.map((c) => [c.name.toLocaleLowerCase('tr-TR'), c]),
  );

  const sanitized: RegionWatchRule[] = [];
  for (const item of rawList.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<RegionWatchRule>;
    const rawCity = typeof obj.cityName === 'string' ? obj.cityName.trim().slice(0, 60) : '';
    if (!rawCity) continue;

    const matchedCity = cityLookup.get(rawCity.toLocaleLowerCase('tr-TR'));
    const lat = Number.isFinite(Number(obj.latitude)) ? Number(obj.latitude) : matchedCity?.lat;
    const lon = Number.isFinite(Number(obj.longitude)) ? Number(obj.longitude) : matchedCity?.lon;
    if (
      lat === undefined ||
      lon === undefined ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < 34 ||
      lat > 43 ||
      lon < 24 ||
      lon > 46
    ) {
      continue;
    }

    const diameterKm = Number.isFinite(Number(obj.diameterKm))
      ? Math.min(CLUSTER_FOCUS_DIAMETER_KM, Math.max(40, Math.round(Number(obj.diameterKm))))
      : CLUSTER_FOCUS_DIAMETER_KM;
    const minMagnitude = Number.isFinite(Number(obj.minMagnitude))
      ? Math.min(7.0, Math.max(1.5, Number(Number(obj.minMagnitude).toFixed(1))))
      : 3.5;

    const cleanId =
      typeof obj.id === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(obj.id)
        ? obj.id
        : `rw_${matchedCity ? matchedCity.name : rawCity}_${diameterKm}`.replace(/[^a-zA-Z0-9_-]/g, '_');

    sanitized.push({
      id: cleanId,
      cityName: matchedCity ? matchedCity.name : rawCity,
      latitude: Number(lat.toFixed(4)),
      longitude: Number(lon.toFixed(4)),
      diameterKm,
      minMagnitude,
      notifyOnRiskChange: obj.notifyOnRiskChange !== false,
    });
  }

  return sanitized;
}

export function saveNotificationSettings(
  payload: Partial<NotificationSettingsSavePayload>,
): NotificationSettings {
  const current = loadSettings();

  let nextUserKey = current.pushoverUserKey;
  let nextAppToken = current.pushoverAppToken;

  if (payload.clearPushoverCredentials) {
    nextUserKey = '';
    nextAppToken = '';
  } else {
    if (typeof payload.pushoverUserKeyInput === 'string') {
      const candidate = payload.pushoverUserKeyInput.trim();
      if (candidate && !candidate.includes('•')) {
        nextUserKey = candidate.slice(0, 64);
      }
    }
    if (typeof payload.pushoverAppTokenInput === 'string') {
      const candidate = payload.pushoverAppTokenInput.trim();
      if (candidate && !candidate.includes('•')) {
        nextAppToken = candidate.slice(0, 64);
      }
    }
  }

  const next: StoredNotificationSettings = {
    browserEnabled:
      typeof payload.browserEnabled === 'boolean' ? payload.browserEnabled : current.browserEnabled,
    soundEnabled:
      typeof payload.soundEnabled === 'boolean' ? payload.soundEnabled : current.soundEnabled,
    minMagnitude: Number.isFinite(Number(payload.minMagnitude))
      ? Math.min(7.0, Math.max(1.5, Number(Number(payload.minMagnitude).toFixed(1))))
      : current.minMagnitude,
    swarmAlertsEnabled:
      typeof payload.swarmAlertsEnabled === 'boolean'
        ? payload.swarmAlertsEnabled
        : current.swarmAlertsEnabled,
    riskChangeAlertsEnabled:
      typeof payload.riskChangeAlertsEnabled === 'boolean'
        ? payload.riskChangeAlertsEnabled
        : current.riskChangeAlertsEnabled,
    pushoverEnabled:
      typeof payload.pushoverEnabled === 'boolean'
        ? payload.pushoverEnabled
        : current.pushoverEnabled,
    pushoverUserKey: nextUserKey,
    pushoverAppToken: nextAppToken,
    watchedProvinces: Array.isArray(payload.watchedProvinces)
      ? payload.watchedProvinces
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          .slice(0, 81)
      : current.watchedProvinces,
    regionWatches:
      payload.regionWatches !== undefined
        ? sanitizeRegionWatches(payload.regionWatches)
        : current.regionWatches,
    lastPushoverStatus: current.lastPushoverStatus,
  };

  persistSettings(next);
  if (payload.clearPushoverCredentials || payload.pushoverUserKeyInput || payload.pushoverAppTokenInput) {
    writeRegionPushoverKeys(nextAppToken, nextUserKey);
  }
  return getPublicNotificationSettings();
}

export async function sendPushoverMessage(params: {
  title: string;
  message: string;
  priority?: -1 | 0 | 1;
  sound?: string;
  overrideUserKey?: string;
  overrideAppToken?: string;
}): Promise<{ ok: boolean; message: string }> {
  const settings = loadSettings();
  const resolved = resolvePushoverCredentials(settings);
  const userKey =
    params.overrideUserKey && !params.overrideUserKey.includes('•')
      ? params.overrideUserKey.trim()
      : resolved.userKey;
  const appToken =
    params.overrideAppToken && !params.overrideAppToken.includes('•')
      ? params.overrideAppToken.trim()
      : resolved.appToken;

  if (!userKey || !appToken) {
    const status = {
      ok: false,
      message: 'Pushover User Key veya API Token eksik.',
      at: formatIstanbulTime(Date.now()),
    };
    settings.lastPushoverStatus = status;
    persistSettings(settings);
    return { ok: false, message: status.message };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const body = new URLSearchParams({
      token: appToken,
      user: userKey,
      title: params.title.slice(0, 200),
      message: params.message.slice(0, 1000),
      priority: String(params.priority ?? 0),
    });
    if (params.sound) {
      body.set('sound', params.sound);
    }

    const res = await fetch('https://api.pushover.net/1/messages.json', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: controller.signal,
    });

    const json = (await res.json().catch(() => ({}))) as {
      status?: number;
      errors?: string[];
    };

    if (res.ok && json.status === 1) {
      const status = {
        ok: true,
        message: 'Pushover bildirimi başarıyla iletildi.',
        at: formatIstanbulTime(Date.now()),
      };
      settings.lastPushoverStatus = status;
      persistSettings(settings);
      return { ok: true, message: status.message };
    }

    const errText = json.errors?.join(', ') || `HTTP ${res.status}`;
    const status = {
      ok: false,
      message: `Pushover hatası: ${errText}`,
      at: formatIstanbulTime(Date.now()),
    };
    settings.lastPushoverStatus = status;
    persistSettings(settings);
    return { ok: false, message: status.message };
  } catch (err) {
    const status = {
      ok: false,
      message: err instanceof Error ? `Bağlantı hatası: ${err.message}` : 'Pushover bağlantı hatası',
      at: formatIstanbulTime(Date.now()),
    };
    settings.lastPushoverStatus = status;
    persistSettings(settings);
    return { ok: false, message: status.message };
  } finally {
    clearTimeout(timer);
  }
}

function readPendingRiskChange(snapshot: RegionRiskSnapshot): PendingRiskChange | null {
  const pending = snapshot.pendingRiskChange;
  if (!pending) return null;
  if (pending.direction !== 'up' && pending.direction !== 'down') return null;
  if (!Number.isFinite(pending.sinceMs)) return null;
  return { direction: pending.direction, sinceMs: pending.sinceMs };
}

function riskLevelRank(level: RiskLevel): number {
  switch (level) {
    case 'KRİTİK':
      return 3;
    case 'YÜKSEK':
      return 2;
    case 'ORTA':
      return 1;
    default:
      return 0;
  }
}

function nextRiskHistory(prev: RiskSample[] | undefined, sample: RiskSample, nowMs: number): RiskSample[] {
  const cutoff = nowMs - RISK_HISTORY_RETENTION_MS;
  const pruned = (prev ?? []).filter(
    (entry) =>
      !!entry &&
      Number.isFinite(entry.ts) &&
      entry.ts >= cutoff &&
      Number.isFinite(entry.score) &&
      typeof entry.level === 'string',
  );
  const last = pruned[pruned.length - 1];
  const skipAppend =
    !!last &&
    last.level === sample.level &&
    last.score === sample.score &&
    sample.ts - last.ts < RISK_HISTORY_HEARTBEAT_MS;
  if (skipAppend) {
    if ((prev?.length ?? 0) === pruned.length) return prev ?? pruned;
    return pruned;
  }
  const next = pruned.slice();
  next.push({ ts: sample.ts, score: sample.score, level: sample.level });
  return next.length > 500 ? next.slice(next.length - 500) : next;
}

function swarmCriticalAlreadySent(known: Set<string>, swarmId: string): boolean {
  return known.has(swarmId) || known.has(`${swarmId}_KRİTİK`);
}

function riskLevelAtOrBefore(history: RiskSample[] | undefined, cutoffMs: number): RiskLevel | null {
  let found: RiskLevel | null = null;
  for (const sample of history ?? []) {
    if (Number.isFinite(sample.ts) && sample.ts <= cutoffMs) found = sample.level;
  }
  return found;
}

function computeZoneRisk(
  catalogEvents: EarthquakeEvent[],
  swarms: SwarmAlert[],
  lat: number,
  lon: number,
  radiusKm: number,
  windowDays: number,
  nowMs: number,
): {
  score: number;
  level: RiskLevel;
  events24h: number;
  maxMag30d: number;
  staLtaRatio: number;
  bValue: number;
} {
  const oneDayMs = 24 * 60 * 60 * 1000;
  const thirtyDaysMs = 30 * oneDayMs;

  const zoneEvents = catalogEvents.filter(
    (e) => haversineKm(lat, lon, e.latitude, e.longitude) <= radiusKm,
  );
  const events24h = zoneEvents.filter((e) => nowMs - e.timestamp <= oneDayMs).length;
  const events30dList = zoneEvents.filter((e) => nowMs - e.timestamp <= thirtyDaysMs);
  const maxMag30d =
    events30dList.length > 0 ? Math.max(...events30dList.map((e) => e.magnitude)) : 0;

  const gr = estimateGutenbergRichter(zoneEvents);
  const avgDailyBaseline = Math.max(0.4, zoneEvents.length / Math.max(7, windowDays));
  const staLtaRatio = Number((events24h / avgDailyBaseline).toFixed(2));
  const activeSwarm = swarms.some(
    (sw) => haversineKm(lat, lon, sw.centerLat, sw.centerLon) <= radiusKm,
  );

  const bStressComponent = Math.max(0, Math.min(30, (1.15 - gr.bValue) * 65));
  const rateComponent = Math.min(28, staLtaRatio * 10);
  const energyComponent = Math.min(24, maxMag30d * 4.5);
  const swarmBonus = activeSwarm ? 14 : 0;

  const score = Number(
    Math.min(98, Math.max(12, bStressComponent + rateComponent + energyComponent + swarmBonus)).toFixed(1),
  );

  let level: RiskLevel = 'DÜŞÜK';
  if (score >= 72) level = 'KRİTİK';
  else if (score >= 52) level = 'YÜKSEK';
  else if (score >= 32) level = 'ORTA';

  return {
    score,
    level,
    events24h,
    maxMag30d: Number(maxMag30d.toFixed(1)),
    staLtaRatio,
    bValue: gr.bValue,
  };
}

export function getServerAlertHistory(): AppNotification[] {
  return loadState().alertHistory;
}

export function resetNotificationCachesForTests() {
  cachedSettings = null;
  cachedState = null;
}

export function markAllServerAlertsRead(): AppNotification[] {
  const state = loadState();
  state.alertHistory = state.alertHistory.map((item) => ({ ...item, read: true }));
  persistState(state);
  return state.alertHistory;
}

function collectEventIds(ev: EarthquakeEvent): string[] {
  const ids = [ev.id];
  if (ev.kandilliId) ids.push(ev.kandilliId);
  if (ev.afadId) {
    ids.push(ev.afadId);
    ids.push(`afad_${ev.afadId}`);
  }
  return ids;
}

function isSameEarthquakeFingerprint(ev: EarthquakeEvent, fp: NotifiedEventFingerprint): boolean {
  if (Math.abs(ev.timestamp - fp.timestamp) > 75_000) return false;
  return haversineKm(ev.latitude, ev.longitude, fp.lat, fp.lon) <= 45;
}

function toFingerprint(ev: EarthquakeEvent): NotifiedEventFingerprint {
  return {
    id: ev.id,
    altIds: collectEventIds(ev),
    timestamp: ev.timestamp,
    lat: ev.latitude,
    lon: ev.longitude,
    mag: ev.magnitude,
  };
}

export function evaluateAndDispatchNotifications(params: {
  events: EarthquakeEvent[];
  swarms: SwarmAlert[];
  regionalForecasts: RegionalForecast[];
  criticalSurgeHits: CriticalSurgeHitLog[];
  windowDays: number;
  nowMs: number;
}): Promise<AppNotification[]> {
  const run = evalQueue.then(() => evaluateAndDispatchNotificationsInternal(params));
  evalQueue = run.catch(() => undefined);
  return run;
}

async function evaluateAndDispatchNotificationsInternal(params: {
  events: EarthquakeEvent[];
  swarms: SwarmAlert[];
  regionalForecasts: RegionalForecast[];
  criticalSurgeHits: CriticalSurgeHitLog[];
  windowDays: number;
  nowMs: number;
}): Promise<AppNotification[]> {
  const { events, swarms, regionalForecasts, criticalSurgeHits, windowDays, nowMs } = params;
  const settings = loadSettings();
  const state = loadState();

  const watches = settings.regionWatches;
  const canSendPushover = settings.pushoverEnabled;

  // Build current risk snapshots for watched cities (or core regional forecasts)
  const riskTargets: Array<{
    key: string;
    name: string;
    lat: number;
    lon: number;
    diameterKm: number;
    notify: boolean;
    metrics: {
      score: number;
      level: RiskLevel;
      events24h: number;
      maxMag30d: number;
      staLtaRatio: number;
      bValue: number;
    };
  }> = [];

  if (watches.length > 0) {
    for (const w of watches) {
      const metrics = computeZoneRisk(
        events,
        swarms,
        w.latitude,
        w.longitude,
        w.diameterKm / 2,
        windowDays,
        nowMs,
      );
      riskTargets.push({
        key: `watch_${w.id}`,
        name: `${w.cityName} (${w.diameterKm} km)`,
        lat: w.latitude,
        lon: w.longitude,
        diameterKm: w.diameterKm,
        notify: settings.riskChangeAlertsEnabled && w.notifyOnRiskChange,
        metrics,
      });
    }
  } else {
    for (const reg of regionalForecasts) {
      riskTargets.push({
        key: `reg_${reg.regionId}`,
        name: `${reg.name} (${Math.round(reg.radiusKm * 2)} km)`,
        lat: reg.centerLat,
        lon: reg.centerLon,
        diameterKm: Math.round(reg.radiusKm * 2),
        notify: settings.riskChangeAlertsEnabled,
        metrics: {
          score: reg.riskScore,
          level: reg.riskLevel,
          events24h: reg.events24h,
          maxMag30d: reg.maxMag30d,
          staLtaRatio: reg.staLtaRatio,
          bValue: reg.bValue,
        },
      });
    }
  }

  const recentSeedEvents = events.filter((e) => nowMs - e.timestamp <= 24 * 60 * 60 * 1000).slice(0, 500);

  // First boot initialization: record baselines without spamming old events
  if (!state.initialized) {
    const seedIds = new Set<string>();
    const seedFingerprints: NotifiedEventFingerprint[] = [];
    for (const ev of recentSeedEvents) {
      for (const id of collectEventIds(ev)) seedIds.add(id);
      seedFingerprints.push(toFingerprint(ev));
    }
    state.notifiedEventIds = Array.from(seedIds).slice(0, 1200);
    state.notifiedEventFingerprints = seedFingerprints;
    state.notifiedSwarmKeys = swarms.map((s) => `${s.id}_${s.severity}`);
    state.notifiedHitIds = criticalSurgeHits.map((h) => h.hitId);
    for (const target of riskTargets) {
      state.regionRiskSnapshots[target.key] = {
        score: target.metrics.score,
        level: target.metrics.level,
        updatedAtMs: nowMs,
        name: target.name,
        history: [{ ts: nowMs, score: target.metrics.score, level: target.metrics.level }],
      };
    }
    state.initialized = true;
    persistState(state);
    return state.alertHistory;
  }

  let stateDirty = false;
  const knownEventSet = new Set(state.notifiedEventIds);
  const recentFingerprints: NotifiedEventFingerprint[] = state.notifiedEventFingerprints.filter(
    (fp) => nowMs - fp.timestamp <= 36 * 60 * 60 * 1000,
  );
  if (recentFingerprints.length !== state.notifiedEventFingerprints.length) {
    stateDirty = true;
  }
  const knownSwarmSet = new Set(state.notifiedSwarmKeys);
  const knownHitSet = new Set(state.notifiedHitIds);

  const pushQueue: Array<{ notif: AppNotification; priority: -1 | 0 | 1; sound?: string }> = [];

  // 1. Risk Increase / Decrease detection
  for (const target of riskTargets) {
    const prev = state.regionRiskSnapshots[target.key];
    const curr = target.metrics;

    if (!prev) {
      state.regionRiskSnapshots[target.key] = {
        score: curr.score,
        level: curr.level,
        updatedAtMs: nowMs,
        name: target.name,
        history: [{ ts: nowMs, score: curr.score, level: curr.level }],
      };
      stateDirty = true;
      continue;
    }

    const prevRank = riskLevelRank(prev.level);
    const currRank = riskLevelRank(curr.level);
    const scoreDiff = curr.score - prev.score;

    const leveledUp = currRank > prevRank && scoreDiff >= 4;
    const sharpJump = currRank === prevRank && scoreDiff >= 14 && curr.score >= 48;
    const leveledDown = currRank < prevRank && scoreDiff <= -5;
    const sharpDrop = currRank === prevRank && scoreDiff <= -15 && prev.score >= 48;
    const rise = leveledUp || sharpJump;
    const fall = leveledDown || sharpDrop;
    const pending = readPendingRiskChange(prev);
    const history = nextRiskHistory(prev.history, { ts: nowMs, score: curr.score, level: curr.level }, nowMs);
    const rankDelta = currRank - prevRank;
    const largeMove = scoreDiff >= 14 || scoreDiff <= -15 || Math.abs(rankDelta) >= 2;
    let snapshotWritten = false;

    const enteringCritical = curr.level === 'KRİTİK' && prev.level !== 'KRİTİK';

    const confirmedAgainstLookback = (direction: 'up' | 'down') => {
      // First entry into KRİTİK is the large/critical path: 30 minutes at KRİTİK, no 2-hour lookback.
      if (largeMove || (direction === 'up' && enteringCritical)) return true;
      const pastLevel = riskLevelAtOrBefore(history, nowMs - RISK_BOUNDARY_LOOKBACK_MS);
      if (!pastLevel) return false;
      const pastRank = riskLevelRank(pastLevel);
      return direction === 'up' ? currRank > pastRank : currRank < pastRank;
    };

    const writeSnapshot = (next: RegionRiskSnapshot) => {
      state.regionRiskSnapshots[target.key] = next;
      stateDirty = true;
      snapshotWritten = true;
    };

    const keepBaseline = (pendingRiskChange?: PendingRiskChange) => {
      const next: RegionRiskSnapshot = {
        score: prev.score,
        level: prev.level,
        updatedAtMs: prev.updatedAtMs,
        name: prev.name,
        history,
      };
      if (pendingRiskChange) next.pendingRiskChange = pendingRiskChange;
      writeSnapshot(next);
    };

    if (target.notify && rise) {
      const armed = pending?.direction === 'up' ? pending : null;
      if (armed && nowMs - armed.sinceMs >= RISK_DIRECTION_DWELL_MS && confirmedAgainstLookback('up')) {
        // Only a rise whose new level is KRİTİK (score ≥ 72) is visible. Lower rises still settle the snapshot.
        if (curr.level === 'KRİTİK') {
          const notif: AppNotification = {
            id: `risk_up_${target.key}_${nowMs}`,
            type: 'RISK_INCREASE',
            severity: 'KRİTİK',
            title: `▲ Risk Arttı: ${target.name}`,
            message: `Risk ${prev.level} (${prev.score.toFixed(0)}) → ${curr.level} (${curr.score.toFixed(0)}/100) seviyesine yükseldi. Son 24s: ${curr.events24h} deprem, hız ${curr.staLtaRatio.toFixed(1)}x, maks M ${curr.maxMag30d.toFixed(1)}.`,
            timestamp: nowMs,
            read: false,
            latitude: target.lat,
            longitude: target.lon,
            province: target.name,
          };
          pushQueue.push({ notif, priority: 1, sound: 'siren' });
        }
        writeSnapshot({
          score: curr.score,
          level: curr.level,
          updatedAtMs: nowMs,
          name: target.name,
          history,
        });
      } else {
        keepBaseline(armed ?? { direction: 'up', sinceMs: nowMs });
      }
    } else if (target.notify && fall) {
      const armed = pending?.direction === 'down' ? pending : null;
      if (armed && nowMs - armed.sinceMs >= RISK_DIRECTION_DWELL_MS && confirmedAgainstLookback('down')) {
        // Track the fall so the baseline moves, but never Pushover and never a visible row.
        writeSnapshot({
          score: curr.score,
          level: curr.level,
          updatedAtMs: nowMs,
          name: target.name,
          history,
        });
      } else {
        keepBaseline(armed ?? { direction: 'down', sinceMs: nowMs });
      }
    } else if (pending) {
      keepBaseline();
    } else if (Math.abs(scoreDiff) >= 1) {
      // Keep snapshot quietly updated on minor drift without altering baseline threshold until change
      if (currRank === prevRank && Math.abs(scoreDiff) < 3) {
        // Keep anchor stable to allow detecting gradual cumulative drift
      } else if (!target.notify) {
        writeSnapshot({
          score: curr.score,
          level: curr.level,
          updatedAtMs: nowMs,
          name: target.name,
          history,
        });
      }
    }

    if (!snapshotWritten && history !== prev.history) {
      writeSnapshot({
        score: prev.score,
        level: prev.level,
        updatedAtMs: prev.updatedAtMs,
        name: prev.name,
        history,
        ...(pending ? { pendingRiskChange: pending } : {}),
      });
    }
  }

  // 2. New Earthquakes matching City+Diameter watches (or global fallback)
  // Only evaluate recent events (<= 3h); deduplicate by ID, KOERI/AFAD sub-IDs, spatiotemporal match, and alertHistory
  const recentWindowEvents = events.filter((ev) => nowMs - ev.timestamp <= 3 * 60 * 60 * 1000);
  for (const ev of recentWindowEvents) {
    const evIds = collectEventIds(ev);
    const alreadyKnownById = evIds.some((id) => knownEventSet.has(id));
    const alreadyKnownByGeoTime = recentFingerprints.some((fp) => isSameEarthquakeFingerprint(ev, fp));
    const alreadyInHistory = state.alertHistory.some(
      (hist) =>
        hist.type === 'EARTHQUAKE' &&
        (hist.id === `srv_ev_${ev.id}` ||
          (hist.latitude !== undefined &&
            hist.longitude !== undefined &&
            hist.message.includes(ev.localTimeStr) &&
            haversineKm(hist.latitude, hist.longitude, ev.latitude, ev.longitude) <= 45)),
    );

    if (alreadyKnownById || alreadyKnownByGeoTime || alreadyInHistory) {
      for (const id of evIds) {
        if (!knownEventSet.has(id)) {
          knownEventSet.add(id);
          stateDirty = true;
        }
      }
      if (!alreadyKnownByGeoTime) {
        recentFingerprints.unshift(toFingerprint(ev));
        stateDirty = true;
      }
      continue;
    }

    for (const id of evIds) knownEventSet.add(id);
    recentFingerprints.unshift(toFingerprint(ev));
    stateDirty = true;

    let matchedRuleName: string | null = null;
    if (watches.length > 0) {
      const matchingWatch = watches.find(
        (w) =>
          ev.magnitude >= w.minMagnitude &&
          haversineKm(w.latitude, w.longitude, ev.latitude, ev.longitude) <= w.diameterKm / 2,
      );
      if (matchingWatch) {
        matchedRuleName = `${matchingWatch.cityName} (${matchingWatch.diameterKm} km)`;
      }
    } else {
      const matchesProvince =
        settings.watchedProvinces.length === 0 ||
        settings.watchedProvinces.some((p) =>
          ev.province.toLocaleLowerCase('tr-TR').includes(p.toLocaleLowerCase('tr-TR')),
        );
      if (ev.magnitude >= settings.minMagnitude && matchesProvince) {
        matchedRuleName = ev.province;
      }
    }

    if (matchedRuleName) {
      const sev: AlertSeverity =
        ev.magnitude >= 4.5 ? 'KRİTİK' : ev.magnitude >= 3.5 ? 'YÜKSEK' : 'ORTA';
      const notif: AppNotification = {
        id: `srv_ev_${ev.id}`,
        type: 'EARTHQUAKE',
        severity: sev,
        title: `Deprem Uyarısı: M ${ev.magnitude.toFixed(1)} · ${matchedRuleName}`,
        message: `${ev.location} · Derinlik ${ev.depthKm.toFixed(1)} km · ${ev.localTimeStr} TRT`,
        timestamp: nowMs,
        read: false,
        latitude: ev.latitude,
        longitude: ev.longitude,
        magnitude: ev.magnitude,
        province: ev.province,
      };
      pushQueue.push({
        notif,
        priority: ev.magnitude >= 4.5 ? 1 : 0,
        sound: ev.magnitude >= 4.5 ? 'siren' : 'pushover',
      });
    }
  }

  // 3. New Seismic Swarm Spikes
  const swarmKeysBefore = new Set(knownSwarmSet);
  if (settings.swarmAlertsEnabled) {
    for (const sw of swarms) {
      // One Aktivite Artışı per swarm, the first time it is KRİTİK and clearly above baseline.
      if (sw.severity !== 'KRİTİK') continue;
      if (sw.rateRatio < SWARM_NOTIFY_MIN_RATE_RATIO) continue;
      if (swarmCriticalAlreadySent(knownSwarmSet, sw.id)) continue;

      const swKey = `${sw.id}_KRİTİK`;
      let matched = false;
      if (watches.length > 0) {
        matched = watches.some(
          (w) =>
            haversineKm(w.latitude, w.longitude, sw.centerLat, sw.centerLon) <=
            w.diameterKm / 2 + sw.radiusKm * 0.4,
        );
      } else {
        matched =
          settings.watchedProvinces.length === 0 ||
          settings.watchedProvinces.some((p) =>
            sw.province.toLocaleLowerCase('tr-TR').includes(p.toLocaleLowerCase('tr-TR')),
          );
      }

      if (matched) {
        knownSwarmSet.add(sw.id);
        knownSwarmSet.add(swKey);
        stateDirty = true;
        const notif: AppNotification = {
          id: `srv_sw_${swKey}_${nowMs}`,
          type: 'SWARM',
          severity: 'KRİTİK',
          title: `Aktivite Artışı (${sw.severity}): ${sw.regionName}`,
          message: sw.summary,
          timestamp: nowMs,
          read: false,
          latitude: sw.centerLat,
          longitude: sw.centerLon,
          province: sw.province,
        };
        pushQueue.push({
          notif,
          priority: 1,
          sound: 'siren',
        });
      }
    }
  }

  // 4. Critical Surge -> M >= 4.0 Follow-Up Verification Hit
  for (const hit of criticalSurgeHits) {
    if (knownHitSet.has(hit.hitId)) continue;
    knownHitSet.add(hit.hitId);
    stateDirty = true;

    if (hit.sourceMode === 'CANLI') {
      const notif: AppNotification = {
        id: `srv_hit_${hit.hitId}`,
        type: 'SURGE_HIT',
        severity: 'KRİTİK',
        title: `Kritik Artış Sonrası M ${hit.eventMagnitude.toFixed(1)} · ${hit.regionName}`,
        message: formatSurgeHitMessage(hit),
        timestamp: nowMs,
        read: false,
        latitude: hit.eventLatitude,
        longitude: hit.eventLongitude,
        magnitude: hit.eventMagnitude,
        province: hit.province,
      };
      pushQueue.push({ notif, priority: 1, sound: 'siren' });
    }
  }

  // 5. One daily reminder while a critical rise is still active and stress is still rising.
  if (settings.swarmAlertsEnabled) {
    const continuing = swarms
      .filter(
        (sw) =>
          sw.severity === 'KRİTİK' &&
          (swarmKeysBefore.has(sw.id) || swarmKeysBefore.has(`${sw.id}_${sw.severity}`)),
      )
      .filter((sw) => {
        if (watches.length > 0) {
          return watches.some(
            (w) =>
              haversineKm(w.latitude, w.longitude, sw.centerLat, sw.centerLon) <=
              w.diameterKm / 2 + sw.radiusKm * 0.4,
          );
        }
        return (
          settings.watchedProvinces.length === 0 ||
          settings.watchedProvinces.some((p) =>
            sw.province.toLocaleLowerCase('tr-TR').includes(p.toLocaleLowerCase('tr-TR')),
          )
        );
      })
      .sort((a, b) => b.zScore - a.zScore);

    const sw = continuing[0];
    const forecast = sw
      ? regionalForecasts.find(
          (reg) =>
            reg.regionId === sw.id ||
            haversineKm(reg.centerLat, reg.centerLon, sw.centerLat, sw.centerLon) <=
              Math.max(sw.radiusKm, reg.radiusKm),
        )
      : undefined;
    const stressRising = forecast?.trend === 'ARTIŞTA';
    if (
      sw &&
      shouldSendCriticalDailyReminder({
        criticalActive: true,
        stressRising,
        nowMs,
        lastReminderDayKey: state.lastCriticalReminderDayKey,
      })
    ) {
      const notif: AppNotification = {
        id: `srv_sw_daily_${sw.id}_${criticalReminderDayKey(nowMs)}`,
        type: 'SWARM',
        severity: 'KRİTİK',
        title: `Kritik Artış Sürüyor: ${sw.regionName}`,
        message: `${sw.regionName} kümesinde kritik artış devam ediyor ve stres hâlâ yükseliyor.`,
        timestamp: nowMs,
        read: false,
        latitude: sw.centerLat,
        longitude: sw.centerLon,
        province: sw.province,
      };
      pushQueue.push({ notif, priority: 1, sound: 'siren' });
      state.lastCriticalReminderDayKey = criticalReminderDayKey(nowMs);
      stateDirty = true;
    }
  }

  // Dispatch queued Pushover alerts sequentially & store in persistent alertHistory
  for (const item of pushQueue.slice(0, 6)) {
    if (canSendPushover) {
      const res = await sendPushoverMessage({
        title: item.notif.title,
        message: item.notif.message,
        priority: item.priority,
        sound: item.sound,
      });
      item.notif.pushoverSent = res.ok;
    }
    state.alertHistory.unshift(item.notif);
    stateDirty = true;
  }

  if (stateDirty) {
    // Keep only IDs from recent fingerprints + recent 1200 IDs (newest-first, never evicting fresh events)
    const recentIdSet = new Set<string>();
    for (const fp of recentFingerprints) {
      recentIdSet.add(fp.id);
      for (const alt of fp.altIds) recentIdSet.add(alt);
    }
    for (const id of Array.from(knownEventSet)) {
      recentIdSet.add(id);
      if (recentIdSet.size >= 1200) break;
    }
    state.notifiedEventIds = Array.from(recentIdSet);
    state.notifiedEventFingerprints = recentFingerprints.slice(0, 600);
    state.notifiedSwarmKeys = Array.from(knownSwarmSet).slice(-120);
    state.notifiedHitIds = Array.from(knownHitSet).slice(-120);
    state.alertHistory = state.alertHistory.slice(0, 60);
    persistState(state);
  }

  return state.alertHistory;
}
