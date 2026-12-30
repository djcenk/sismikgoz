import fs from 'fs';
import path from 'path';
import type {
  CriticalSurgeHitLog,
  CriticalSurgeWatch,
  EarthquakeEvent,
  SwarmAlert,
} from '../src/types/seismic.ts';
import { CLUSTER_FOCUS_RADIUS_KM } from './clusterFocus.ts';
import { isCriticalActivity } from './criticalRules.ts';
import { formatIstanbulTime, haversineKm } from './seismicService.ts';

const DATA_DIR = process.env.SISMIKGOZ_DATA_DIR
  ? path.resolve(process.env.SISMIKGOZ_DATA_DIR)
  : path.resolve(process.cwd(), '.data');
const STORE_PATH = path.join(DATA_DIR, 'surge-verification.json');
const TEXT_LOG_PATH = path.join(DATA_DIR, 'critical-surge-hits.log');

const WATCH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // 7 days follow-up window
const LEGACY_WATCH_WINDOW_MS = 5 * 24 * 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const MIN_FOLLOWUP_MAG = 4.0;

interface VerificationStore {
  watches: CriticalSurgeWatch[];
  hits: CriticalSurgeHitLog[];
}

let memoryStore: VerificationStore | null = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadStore(): VerificationStore {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<VerificationStore>;
      memoryStore = {
        watches: Array.isArray(parsed.watches) ? parsed.watches : [],
        hits: Array.isArray(parsed.hits) ? parsed.hits : [],
      };
      return memoryStore;
    }
  } catch (err) {
    console.warn('Uyarı doğrulama deposu okunamadı, sıfırdan başlatılıyor:', err);
  }
  memoryStore = { watches: [], hits: [] };
  return memoryStore;
}

function persistStore(store: VerificationStore, newlyLoggedHits: CriticalSurgeHitLog[]) {
  memoryStore = store;
  try {
    ensureDataDir();
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');

    if (newlyLoggedHits.length > 0) {
      const lines = newlyLoggedHits.map((hit) => {
        const line = `[${hit.loggedAtStr} TRT] [KRİTİK_ARTIŞ_M4_KAYIT] [${hit.sourceMode}] Bölge: ${hit.regionName} | Kritik Artış: ${hit.surgeDetectedAtStr} (${hit.surgeRateRatio}x, +${hit.surgeZScore}σ) -> M ${hit.eventMagnitude.toFixed(1)} Deprem: ${hit.eventLocation} (${hit.eventTimeStr} TRT, +${hit.elapsedHours} saat sonra, ${hit.distanceKm} km)`;
        console.info(line);
        return line;
      });
      fs.appendFileSync(TEXT_LOG_PATH, `${lines.join('\n')}\n`, 'utf8');
    }
  } catch (err) {
    console.error('Kritik artış doğrulama kaydı diske yazılamadı:', err);
  }
}

function isSameEarthquakeHit(existing: CriticalSurgeHitLog, ev: EarthquakeEvent): boolean {
  if (existing.eventId === ev.id) return true;
  if (
    Math.abs(existing.eventTimeMs - ev.timestamp) <= 60_000 &&
    haversineKm(existing.eventLatitude, existing.eventLongitude, ev.latitude, ev.longitude) <= 25
  ) {
    return true;
  }
  return false;
}

export function resetSurgeVerificationForTests() {
  memoryStore = null;
}

export function syncCriticalSurgeVerification(params: {
  swarms: SwarmAlert[];
  fullCatalog: EarthquakeEvent[];
  nowMs: number;
  radiusKm: number;
}): {
  criticalSurgeWatches: CriticalSurgeWatch[];
  criticalSurgeHits: CriticalSurgeHitLog[];
} {
  const { swarms, fullCatalog, nowMs, radiusKm } = params;
  const store = loadStore();
  let dirty = false;
  const newlyLoggedHits: CriticalSurgeHitLog[] = [];

  // Watches opened under the previous 5-day window keep counting through day 7.
  for (const watch of store.watches) {
    const span = watch.expiresAtMs - watch.detectedAtMs;
    if (span > 0 && span <= LEGACY_WATCH_WINDOW_MS + 60_000 && span < WATCH_WINDOW_MS - 60_000) {
      watch.expiresAtMs = watch.detectedAtMs + WATCH_WINDOW_MS;
      watch.expiresAtStr = formatIstanbulTime(watch.expiresAtMs);
      dirty = true;
    }
  }

  // Prune watches expired more than 7 days ago (keep total recent history neat)
  const beforeWatchCount = store.watches.length;
  store.watches = store.watches.filter((w) => nowMs - w.expiresAtMs <= WATCH_WINDOW_MS);
  if (store.watches.length !== beforeWatchCount) {
    dirty = true;
  }

  // 1. Register or refresh live KRİTİK surge watches (preserving original detectedAtMs)
  for (const sw of swarms) {
    if (sw.severity !== 'KRİTİK') continue;

    const existing = store.watches.find(
      (w) =>
        w.expiresAtMs >= nowMs &&
        haversineKm(w.centerLat, w.centerLon, sw.centerLat, sw.centerLon) <= Math.max(45, radiusKm * 0.9),
    );

    const focusRadiusKm = sw.radiusKm > 0 ? sw.radiusKm : radiusKm;

    if (existing) {
      if (sw.rateRatio > existing.rateRatio || sw.zScore > existing.zScore) {
        existing.rateRatio = Math.max(existing.rateRatio, sw.rateRatio);
        existing.zScore = Math.max(existing.zScore, sw.zScore);
        dirty = true;
      }
      if (existing.radiusKm !== focusRadiusKm) {
        existing.radiusKm = focusRadiusKm;
        dirty = true;
      }
    } else {
      const watch: CriticalSurgeWatch = {
        watchId: `watch_${sw.province}_${sw.centerLat.toFixed(1)}_${sw.centerLon.toFixed(1)}_${nowMs}`,
        regionName: sw.regionName,
        province: sw.province,
        centerLat: sw.centerLat,
        centerLon: sw.centerLon,
        radiusKm: focusRadiusKm,
        detectedAtMs: nowMs,
        detectedAtStr: formatIstanbulTime(nowMs),
        expiresAtMs: nowMs + WATCH_WINDOW_MS,
        expiresAtStr: formatIstanbulTime(nowMs + WATCH_WINDOW_MS),
        rateRatio: sw.rateRatio,
        zScore: sw.zScore,
        initialEventCount24h: sw.eventCount24h,
        initialMaxMag: sw.maxMagnitude,
      };
      store.watches.push(watch);
      dirty = true;
    }
  }

  // Watches left open after the swarm drops off still follow the focus radius.
  for (const watch of store.watches) {
    if (watch.expiresAtMs < nowMs || watch.radiusKm <= CLUSTER_FOCUS_RADIUS_KM) continue;
    const match = swarms.find(
      (sw) => haversineKm(watch.centerLat, watch.centerLon, sw.centerLat, sw.centerLon) <= Math.max(45, radiusKm * 0.9),
    );
    const capKm = match ? Math.max(CLUSTER_FOCUS_RADIUS_KM, match.radiusKm) : CLUSTER_FOCUS_RADIUS_KM;
    if (watch.radiusKm > capKm) {
      watch.radiusKm = capKm;
      dirty = true;
    }
  }

  // 2. Match any M >= 4.0 event occurring strictly AFTER a watch was detected and within its 7-day window
  const majorEvents = fullCatalog.filter((e) => e.magnitude >= MIN_FOLLOWUP_MAG);
  for (const watch of store.watches) {
    for (const ev of majorEvents) {
      if (ev.timestamp <= watch.detectedAtMs || ev.timestamp > watch.expiresAtMs) continue;
      const distKm = haversineKm(watch.centerLat, watch.centerLon, ev.latitude, ev.longitude);
      if (distKm > watch.radiusKm) continue;

      if (store.hits.some((h) => isSameEarthquakeHit(h, ev))) continue;

      const hit: CriticalSurgeHitLog = {
        hitId: `hit_${watch.watchId}_${ev.id}`,
        watchId: watch.watchId,
        regionName: watch.regionName,
        province: watch.province,
        surgeDetectedAtMs: watch.detectedAtMs,
        surgeDetectedAtStr: watch.detectedAtStr,
        surgeRateRatio: watch.rateRatio,
        surgeZScore: watch.zScore,
        eventId: ev.id,
        eventMagnitude: Number(ev.magnitude.toFixed(1)),
        eventTimeMs: ev.timestamp,
        eventTimeStr: ev.localTimeStr,
        eventLocation: ev.location,
        eventLatitude: ev.latitude,
        eventLongitude: ev.longitude,
        distanceKm: Number(distKm.toFixed(1)),
        elapsedHours: Number(((ev.timestamp - watch.detectedAtMs) / 3_600_000).toFixed(1)),
        loggedAtStr: formatIstanbulTime(nowMs),
        sourceMode: 'CANLI',
      };
      store.hits.push(hit);
      newlyLoggedHits.push(hit);
      dirty = true;
    }
  }

  // 3. Causal retrospective scan on catalog: detect if a critical surge preceded any M >= 4.0 within 1-96h
  const checkpointsBeforeHours = [96, 72, 48, 36, 24, 12, 6, 2, 1];
  for (const ev4 of majorEvents) {
    if (store.hits.some((h) => isSameEarthquakeHit(h, ev4))) continue;

    const localCatalog = fullCatalog.filter(
      (e) =>
        e.id !== ev4.id &&
        e.timestamp < ev4.timestamp &&
        haversineKm(ev4.latitude, ev4.longitude, e.latitude, e.longitude) <= radiusKm * 1.15,
    );

    if (localCatalog.length < 4) continue;

    for (const hoursBefore of checkpointsBeforeHours) {
      const tCheck = ev4.timestamp - hoursBefore * 3_600_000;
      const prior24h = localCatalog.filter(
        (e) =>
          e.timestamp > tCheck - ONE_DAY_MS &&
          e.timestamp <= tCheck &&
          haversineKm(ev4.latitude, ev4.longitude, e.latitude, e.longitude) <= radiusKm,
      );

      if (prior24h.length < 3) continue;

      const priorBaseline = localCatalog.filter(
        (e) => e.timestamp <= tCheck - ONE_DAY_MS && e.timestamp >= tCheck - 30 * ONE_DAY_MS,
      );
      const baselineDays =
        priorBaseline.length > 0
          ? Math.max(7, (tCheck - ONE_DAY_MS - Math.min(...priorBaseline.map((e) => e.timestamp))) / ONE_DAY_MS)
          : 29;
      const baselineDailyAvg = Math.max(0.25, priorBaseline.length / baselineDays);
      const rateRatio = Number((prior24h.length / baselineDailyAvg).toFixed(2));
      const zScore = Number(
        ((prior24h.length - baselineDailyAvg) / Math.sqrt(Math.max(0.3, baselineDailyAvg))).toFixed(2),
      );
      const maxPriorMag = Math.max(...prior24h.map((e) => e.magnitude));

      const wasCriticalPrior = isCriticalActivity({
        zScore,
        rateRatio,
        count24h: prior24h.length,
        maxMagnitude: maxPriorMag,
        baselineDailyAvg,
      });
      if (!wasCriticalPrior) continue;

      const centroidLat = prior24h.reduce((sum, e) => sum + e.latitude, 0) / prior24h.length;
      const centroidLon = prior24h.reduce((sum, e) => sum + e.longitude, 0) / prior24h.length;
      const clusterExtentKm = Math.max(
        ...prior24h.map((e) => haversineKm(centroidLat, centroidLon, e.latitude, e.longitude)),
      );
      const distFromCluster = haversineKm(centroidLat, centroidLon, ev4.latitude, ev4.longitude);
      if (distFromCluster > Math.max(clusterExtentKm, 1)) continue;

      const hit: CriticalSurgeHitLog = {
        hitId: `hist_${ev4.province}_${tCheck}_${ev4.id}`,
        watchId: `hist_watch_${ev4.province}_${tCheck}`,
        regionName: `${ev4.province} Kümesi`,
        province: ev4.province,
        surgeDetectedAtMs: tCheck,
        surgeDetectedAtStr: formatIstanbulTime(tCheck),
        surgeRateRatio: rateRatio,
        surgeZScore: zScore,
        eventId: ev4.id,
        eventMagnitude: Number(ev4.magnitude.toFixed(1)),
        eventTimeMs: ev4.timestamp,
        eventTimeStr: ev4.localTimeStr,
        eventLocation: ev4.location,
        eventLatitude: ev4.latitude,
        eventLongitude: ev4.longitude,
        distanceKm: Number(distFromCluster.toFixed(1)),
        elapsedHours: hoursBefore,
        loggedAtStr: formatIstanbulTime(nowMs),
        sourceMode: 'GEÇMİŞ_TARAMA',
      };
      store.hits.push(hit);
      newlyLoggedHits.push(hit);
      dirty = true;
      break;
    }
  }

  store.hits.sort((a, b) => b.eventTimeMs - a.eventTimeMs);
  if (store.hits.length > 100) {
    store.hits = store.hits.slice(0, 100);
    dirty = true;
  }

  if (dirty) {
    persistStore(store, newlyLoggedHits);
  }

  const activeWatches = store.watches
    .filter((w) => w.expiresAtMs >= nowMs)
    .sort((a, b) => b.zScore - a.zScore || b.detectedAtMs - a.detectedAtMs);

  return {
    criticalSurgeWatches: activeWatches,
    criticalSurgeHits: store.hits,
  };
}
