import type { EarthquakeEvent, SeismicSource, SourceHealth } from '../src/types/seismic.ts';

interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

const LIVE_CACHE_TTL_MS = 25_000;
const HISTORY_CACHE_TTL_MS = 10 * 60_000;

let liveCache: CacheEntry<{
  kandilli: EarthquakeEvent[];
  afadRecent: EarthquakeEvent[];
  health: SourceHealth;
  lastUpdatedKandilli: string | null;
  lastUpdatedAfad: string | null;
}> | null = null;

const historyCache = new Map<number, CacheEntry<EarthquakeEvent[]>>();

const TURKISH_PROVINCES = [
  'ADANA', 'ADIYAMAN', 'AFYONKARAHISAR', 'AFYON', 'AGRI', 'AKSARAY', 'AMASYA', 'ANKARA',
  'ANTALYA', 'ARDAHAN', 'ARTVIN', 'AYDIN', 'BALIKESIR', 'BARTIN', 'BATMAN', 'BAYBURT',
  'BILECIK', 'BINGOL', 'BITLIS', 'BOLU', 'BURDUR', 'BURSA', 'CANAKKALE', 'CANKIRI',
  'CORUM', 'DENIZLI', 'DIYARBAKIR', 'DUZCE', 'EDIRNE', 'ELAZIG', 'ERZINCAN', 'ERZURUM',
  'ESKISEHIR', 'GAZIANTEP', 'GIRESUN', 'GUMUSHANE', 'HAKKARI', 'HATAY', 'IGDIR', 'ISPARTA',
  'ISTANBUL', 'IZMIR', 'KAHRAMANMARAS', 'KARABUK', 'KARAMAN', 'KARS', 'KASTAMONU', 'KAYSERI',
  'KIRIKKALE', 'KIRKLARELI', 'KIRSEHIR', 'KILIS', 'KOCAELI', 'KONYA', 'KUTAHYA', 'MALATYA',
  'MANISA', 'MARDIN', 'MERSIN', 'MUGLA', 'MUS', 'NEVSEHIR', 'NIGDE', 'ORDU', 'OSMANIYE',
  'RIZE', 'SAKARYA', 'SAMSUN', 'SIIRT', 'SINOP', 'SIVAS', 'SANLIURFA', 'SIRNAK', 'TEKIRDAG',
  'TOKAT', 'TRABZON', 'TUNCELI', 'USAK', 'VAN', 'YALOVA', 'YOZGAT', 'ZONGULDAK',
  'EGE DENIZI', 'AKDENIZ', 'MARMARA DENIZI', 'KARADENIZ',
];

const PROVINCE_DISPLAY_MAP: Record<string, string> = {
  ADANA: 'Adana',
  ADIYAMAN: 'Adıyaman',
  AFYONKARAHISAR: 'Afyonkarahisar',
  AFYON: 'Afyonkarahisar',
  AGRI: 'Ağrı',
  AKSARAY: 'Aksaray',
  AMASYA: 'Amasya',
  ANKARA: 'Ankara',
  ANTALYA: 'Antalya',
  ARDAHAN: 'Ardahan',
  ARTVIN: 'Artvin',
  AYDIN: 'Aydın',
  BALIKESIR: 'Balıkesir',
  BARTIN: 'Bartın',
  BATMAN: 'Batman',
  BAYBURT: 'Bayburt',
  BILECIK: 'Bilecik',
  BINGOL: 'Bingöl',
  BITLIS: 'Bitlis',
  BOLU: 'Bolu',
  BURDUR: 'Burdur',
  BURSA: 'Bursa',
  CANAKKALE: 'Çanakkale',
  CANKIRI: 'Çankırı',
  CORUM: 'Çorum',
  DENIZLI: 'Denizli',
  DIYARBAKIR: 'Diyarbakır',
  DUZCE: 'Düzce',
  EDIRNE: 'Edirne',
  ELAZIG: 'Elazığ',
  ERZINCAN: 'Erzincan',
  ERZURUM: 'Erzurum',
  ESKISEHIR: 'Eskişehir',
  GAZIANTEP: 'Gaziantep',
  GIRESUN: 'Giresun',
  GUMUSHANE: 'Gümüşhane',
  HAKKARI: 'Hakkari',
  HATAY: 'Hatay',
  IGDIR: 'Iğdır',
  ISPARTA: 'Isparta',
  ISTANBUL: 'İstanbul',
  IZMIR: 'İzmir',
  KAHRAMANMARAS: 'Kahramanmaraş',
  KARABUK: 'Karabük',
  KARAMAN: 'Karaman',
  KARS: 'Kars',
  KASTAMONU: 'Kastamonu',
  KAYSERI: 'Kayseri',
  KIRIKKALE: 'Kırıkkale',
  KIRKLARELI: 'Kırklareli',
  KIRSEHIR: 'Kırşehir',
  KILIS: 'Kilis',
  KOCAELI: 'Kocaeli',
  KONYA: 'Konya',
  KUTAHYA: 'Kütahya',
  MALATYA: 'Malatya',
  MANISA: 'Manisa',
  MARDIN: 'Mardin',
  MERSIN: 'Mersin',
  MUGLA: 'Muğla',
  MUS: 'Muş',
  NEVSEHIR: 'Nevşehir',
  NIGDE: 'Niğde',
  ORDU: 'Ordu',
  OSMANIYE: 'Osmaniye',
  RIZE: 'Rize',
  SAKARYA: 'Sakarya',
  SAMSUN: 'Samsun',
  SIIRT: 'Siirt',
  SINOP: 'Sinop',
  SIVAS: 'Sivas',
  SANLIURFA: 'Şanlıurfa',
  SIRNAK: 'Şırnak',
  TEKIRDAG: 'Tekirdağ',
  TOKAT: 'Tokat',
  TRABZON: 'Trabzon',
  TUNCELI: 'Tunceli',
  USAK: 'Uşak',
  VAN: 'Van',
  YALOVA: 'Yalova',
  YOZGAT: 'Yozgat',
  ZONGULDAK: 'Zonguldak',
  'EGE DENIZI': 'Ege Denizi',
  AKDENIZ: 'Akdeniz',
  'MARMARA DENIZI': 'Marmara Denizi',
  KARADENIZ: 'Karadeniz',
};

function normalizeAsciiUpper(input: string): string {
  return input
    .replace(/[İI]/g, 'I')
    .replace(/[ıi]/g, 'I')
    .replace(/[Şş]/g, 'S')
    .replace(/[Ğğ]/g, 'G')
    .replace(/[Üü]/g, 'U')
    .replace(/[Öö]/g, 'O')
    .replace(/[Çç]/g, 'C')
    .toUpperCase();
}

const BORDER_COUNTRY_TAGS: Array<[string, string]> = [
  ['BULGARISTAN', 'Bulgaristan Sınırı'],
  ['YUNANISTAN', 'Yunanistan Sınırı'],
  ['IRAN', 'İran Sınırı'],
  ['IRAK', 'Irak Sınırı'],
  ['GURCISTAN', 'Gürcistan Sınırı'],
  ['ERMENISTAN', 'Ermenistan Sınırı'],
  ['SURIYE', 'Suriye Sınırı'],
];

export function extractProvince(location: string, explicitProvince?: string | null): string {
  const normLoc = normalizeAsciiUpper(location);
  const borderMatch = BORDER_COUNTRY_TAGS.find(([tag]) => normLoc.includes(tag));

  if (explicitProvince && explicitProvince.trim().length > 0) {
    const norm = normalizeAsciiUpper(explicitProvince.trim());
    const mapped = PROVINCE_DISPLAY_MAP[norm] || explicitProvince.trim();
    if (borderMatch && !normLoc.startsWith(norm)) {
      return `${mapped} Sınır Çevresi`;
    }
    return mapped;
  }

  if (borderMatch) {
    return borderMatch[1];
  }

  const parenMatches = [...location.matchAll(/\(([^)]+)\)/g)];
  for (let i = parenMatches.length - 1; i >= 0; i -= 1) {
    const candidate = normalizeAsciiUpper(parenMatches[i][1].trim());
    if (PROVINCE_DISPLAY_MAP[candidate]) {
      return PROVINCE_DISPLAY_MAP[candidate];
    }
  }
  for (const key of TURKISH_PROVINCES) {
    if (normLoc.includes(key)) {
      return PROVINCE_DISPLAY_MAP[key] || key;
    }
  }
  return 'Çevre Bölge';
}

export function computeEnergyJoules(magnitude: number): number {
  return Math.pow(10, 1.5 * magnitude + 4.8);
}

export function formatIstanbulTime(timestampMs: number): string {
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(timestampMs));
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchWithTimeout(url: string, timeoutMs = 9000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'SismikGoz-Observatory/1.0',
        Accept: 'application/json, text/html, */*',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchKandilliDirect(): Promise<EarthquakeEvent[]> {
  const res = await fetchWithTimeout('http://www.koeri.boun.edu.tr/scripts/lst0.asp', 9000);
  if (!res.ok) {
    throw new Error(`KOERI HTTP ${res.status}`);
  }
  const buffer = await res.arrayBuffer();
  const decoder = new TextDecoder('windows-1254');
  const html = decoder.decode(buffer);

  const preMatch = html.match(/<pre>([\s\S]*?)<\/pre>/i);
  if (!preMatch) {
    throw new Error('KOERI <pre> bloğu bulunamadı');
  }

  const lines = preMatch[1].split(/\r?\n/);
  const events: EarthquakeEvent[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!/^\d{4}\.\d{2}\.\d{2}\s+\d{2}:\d{2}:\d{2}/.test(line)) {
      continue;
    }

    const parts = line.split(/\s+/);
    if (parts.length < 9) continue;

    const dateStr = parts[0].replace(/\./g, '-');
    const timeStr = parts[1];
    const lat = Number.parseFloat(parts[2]);
    const lon = Number.parseFloat(parts[3]);
    const depth = Number.parseFloat(parts[4]);
    const mdRaw = parts[5];
    const mlRaw = parts[6];
    const mwRaw = parts[7];

    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(depth)) {
      continue;
    }

    const mw = mwRaw !== '-.-' ? Number.parseFloat(mwRaw) : NaN;
    const ml = mlRaw !== '-.-' ? Number.parseFloat(mlRaw) : NaN;
    const md = mdRaw !== '-.-' ? Number.parseFloat(mdRaw) : NaN;

    let mag = 0;
    let magType = 'ML';
    if (Number.isFinite(mw)) {
      mag = mw;
      magType = 'Mw';
    } else if (Number.isFinite(ml)) {
      mag = ml;
      magType = 'ML';
    } else if (Number.isFinite(md)) {
      mag = md;
      magType = 'MD';
    } else {
      continue;
    }

    const tail = parts.slice(8).join(' ');
    let quality = 'İlksel';
    let location = tail;
    if (tail.includes('İlksel')) {
      location = tail.replace(/\s*İlksel.*$/, '').trim();
      quality = 'İlksel';
    } else if (tail.includes('REVIZE')) {
      const revMatch = tail.match(/(REVIZE.*)$/);
      quality = revMatch ? revMatch[1] : 'Revize';
      location = tail.replace(/\s*REVIZE.*$/, '').trim();
    }

    // KOERI timestamps are in TRT (UTC+3)
    const timestamp = Date.parse(`${dateStr}T${timeStr}+03:00`);
    if (!Number.isFinite(timestamp)) continue;

    const id = `koeri_${timestamp}_${lat.toFixed(3)}_${lon.toFixed(3)}`;
    events.push({
      id,
      kandilliId: id,
      source: 'KANDILLI',
      timestamp,
      isoDate: new Date(timestamp).toISOString(),
      localTimeStr: formatIstanbulTime(timestamp),
      latitude: lat,
      longitude: lon,
      depthKm: depth,
      magnitude: mag,
      magnitudeType: magType,
      kandilliMag: mag,
      kandilliDepth: depth,
      location,
      province: extractProvince(location),
      quality,
      energyJoules: computeEnergyJoules(mag),
    });
  }

  return events;
}

async function fetchKandilliFallbackApi(): Promise<EarthquakeEvent[]> {
  const res = await fetchWithTimeout('https://api.orhanaydogdu.com.tr/deprem/kandilli/live?limit=500', 8000);
  if (!res.ok) {
    throw new Error(`Kandilli API HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    result?: Array<{
      earthquake_id?: string;
      title?: string;
      mag?: number;
      depth?: number;
      geojson?: { coordinates?: [number, number] };
      date_time?: string;
      location_properties?: { epiCenter?: { name?: string } };
    }>;
  };
  const items = json.result ?? [];
  const events: EarthquakeEvent[] = [];

  for (const item of items) {
    const coords = item.geojson?.coordinates;
    if (!coords || coords.length < 2) continue;
    const lon = Number(coords[0]);
    const lat = Number(coords[1]);
    const mag = Number(item.mag);
    const depth = Number(item.depth ?? 5);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(mag)) continue;

    const dateStr = (item.date_time || '').replace(' ', 'T');
    const timestamp = Date.parse(`${dateStr}+03:00`);
    if (!Number.isFinite(timestamp)) continue;

    const location = item.title || 'Bilinmeyen Konum';
    const epiName = item.location_properties?.epiCenter?.name;
    const id = item.earthquake_id || `koeri_api_${timestamp}_${lat.toFixed(3)}`;

    events.push({
      id,
      kandilliId: id,
      source: 'KANDILLI',
      timestamp,
      isoDate: new Date(timestamp).toISOString(),
      localTimeStr: formatIstanbulTime(timestamp),
      latitude: lat,
      longitude: lon,
      depthKm: depth,
      magnitude: mag,
      magnitudeType: 'ML',
      kandilliMag: mag,
      kandilliDepth: depth,
      location,
      province: extractProvince(location, epiName),
      quality: 'İlksel',
      energyJoules: computeEnergyJoules(mag),
    });
  }

  return events;
}

interface AfadRawEvent {
  eventID?: string;
  location?: string;
  latitude?: string | number;
  longitude?: string | number;
  depth?: string | number;
  type?: string;
  magnitude?: string | number;
  province?: string | null;
  district?: string | null;
  date?: string;
  isEventUpdate?: boolean;
}

function formatAfadDateParam(date: Date): string {
  return date.toISOString().slice(0, 19);
}

async function fetchAfadRange(startDate: Date, endDate: Date, limit = 1500): Promise<EarthquakeEvent[]> {
  const params = new URLSearchParams({
    start: formatAfadDateParam(startDate),
    end: formatAfadDateParam(endDate),
    limit: String(limit),
    orderby: 'timedesc',
    minlat: '34.5',
    maxlat: '43.0',
    minlon: '25.0',
    maxlon: '45.5',
  });

  const url = `https://servisnet.afad.gov.tr/apigateway/deprem/apiv2/event/filter?${params.toString()}`;
  const res = await fetchWithTimeout(url, 12000);
  if (!res.ok) {
    throw new Error(`AFAD HTTP ${res.status}`);
  }
  const raw = (await res.json()) as AfadRawEvent[];
  if (!Array.isArray(raw)) {
    return [];
  }

  const events: EarthquakeEvent[] = [];
  for (const item of raw) {
    const lat = Number(item.latitude);
    const lon = Number(item.longitude);
    const depth = Number(item.depth);
    const mag = Number(item.magnitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(mag)) continue;

    const rawDate = item.date || '';
    const isoUtc = rawDate.endsWith('Z') ? rawDate : `${rawDate}Z`;
    const timestamp = Date.parse(isoUtc);
    if (!Number.isFinite(timestamp)) continue;

    const location = (item.location || 'Türkiye').trim();
    const afadId = String(item.eventID || `afad_${timestamp}_${lat.toFixed(3)}`);

    events.push({
      id: `afad_${afadId}`,
      afadId,
      source: 'AFAD',
      timestamp,
      isoDate: new Date(timestamp).toISOString(),
      localTimeStr: formatIstanbulTime(timestamp),
      latitude: lat,
      longitude: lon,
      depthKm: Number.isFinite(depth) ? depth : 7.0,
      magnitude: mag,
      magnitudeType: item.type || 'ML',
      afadMag: mag,
      afadDepth: Number.isFinite(depth) ? depth : 7.0,
      location,
      province: extractProvince(location, item.province),
      district: item.district || undefined,
      quality: item.isEventUpdate ? 'Revize' : 'İlksel',
      energyJoules: computeEnergyJoules(mag),
    });
  }

  return events;
}

async function fetchEmscFallback(): Promise<EarthquakeEvent[]> {
  const start = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString().slice(0, 19);
  const url = `https://www.seismicportal.eu/fdsnws/event/1/query?format=json&start=${start}&minlat=35.0&maxlat=42.5&minlon=25.5&maxlon=45.0&limit=300`;
  const res = await fetchWithTimeout(url, 8000);
  if (!res.ok) throw new Error(`EMSC HTTP ${res.status}`);
  const data = (await res.json()) as {
    features?: Array<{
      id?: string;
      properties?: {
        time?: string;
        mag?: number;
        magtype?: string;
        flynn_region?: string;
        lat?: number;
        lon?: number;
        depth?: number;
      };
    }>;
  };
  const events: EarthquakeEvent[] = [];
  for (const f of data.features ?? []) {
    const p = f.properties;
    if (!p || !p.time || p.mag === undefined || p.lat === undefined || p.lon === undefined) continue;
    const timestamp = Date.parse(p.time);
    if (!Number.isFinite(timestamp)) continue;
    const location = p.flynn_region || 'Türkiye Çevresi';
    events.push({
      id: `emsc_${f.id || timestamp}`,
      source: 'AFAD',
      timestamp,
      isoDate: new Date(timestamp).toISOString(),
      localTimeStr: formatIstanbulTime(timestamp),
      latitude: Number(p.lat),
      longitude: Number(p.lon),
      depthKm: Number(p.depth ?? 10),
      magnitude: Number(p.mag),
      magnitudeType: p.magtype || 'ML',
      location,
      province: extractProvince(location),
      quality: 'EMSC Yedek',
      energyJoules: computeEnergyJoules(Number(p.mag)),
    });
  }
  return events;
}

export async function getLiveSources(): Promise<{
  kandilli: EarthquakeEvent[];
  afadRecent: EarthquakeEvent[];
  health: SourceHealth;
  lastUpdatedKandilli: string | null;
  lastUpdatedAfad: string | null;
}> {
  const now = Date.now();
  if (liveCache && now - liveCache.fetchedAt < LIVE_CACHE_TTL_MS) {
    return liveCache.data;
  }

  let kandilli: EarthquakeEvent[] = liveCache?.data.kandilli ?? [];
  let afadRecent: EarthquakeEvent[] = liveCache?.data.afadRecent ?? [];
  let kandilliOk = false;
  let afadOk = false;
  let kandilliError: string | undefined;
  let afadError: string | undefined;

  const end = new Date();
  const start = new Date(end.getTime() - 4 * 24 * 60 * 60 * 1000);

  const [kandilliRes, afadRes] = await Promise.allSettled([
    fetchKandilliDirect().catch(() => fetchKandilliFallbackApi()),
    fetchAfadRange(start, end, 1000),
  ]);

  if (kandilliRes.status === 'fulfilled' && kandilliRes.value.length > 0) {
    kandilli = kandilliRes.value;
    kandilliOk = true;
  } else if (kandilliRes.status === 'rejected') {
    kandilliError = String(kandilliRes.reason);
  }

  if (afadRes.status === 'fulfilled' && afadRes.value.length > 0) {
    afadRecent = afadRes.value;
    afadOk = true;
  } else if (afadRes.status === 'rejected') {
    afadError = String(afadRes.reason);
  }

  // Tertiary fallback if both upstream feeds fail and cache is empty
  if (kandilli.length === 0 && afadRecent.length === 0) {
    try {
      afadRecent = await fetchEmscFallback();
    } catch {
      // Keep empty gracefully
    }
  }

  const data = {
    kandilli,
    afadRecent,
    health: {
      kandilli: kandilliOk || kandilli.length > 0,
      afad: afadOk || afadRecent.length > 0,
      kandilliError,
      afadError,
    },
    lastUpdatedKandilli: kandilli[0]?.localTimeStr ?? liveCache?.data.lastUpdatedKandilli ?? null,
    lastUpdatedAfad: afadRecent[0]?.localTimeStr ?? liveCache?.data.lastUpdatedAfad ?? null,
  };

  liveCache = { data, fetchedAt: now };
  return data;
}

export async function getHistoricalAfadCatalog(days = 30): Promise<EarthquakeEvent[]> {
  const safeDays = Math.min(Math.max(Math.round(days), 7), 90);
  const now = Date.now();
  const cached = historyCache.get(safeDays);
  if (cached && now - cached.fetchedAt < HISTORY_CACHE_TTL_MS) {
    return cached.data;
  }

  const end = new Date();
  const start = new Date(end.getTime() - safeDays * 24 * 60 * 60 * 1000);
  const limit = safeDays <= 30 ? 4500 : 8000;

  try {
    const events = await fetchAfadRange(start, end, limit);
    if (events.length > 0) {
      historyCache.set(safeDays, { data: events, fetchedAt: now });
      return events;
    }
  } catch (err) {
    console.error('Historical AFAD fetch error, retrying shorter 14d window:', err);
    try {
      const fallbackStart = new Date(end.getTime() - Math.min(safeDays, 14) * 24 * 60 * 60 * 1000);
      const fallbackEvents = await fetchAfadRange(fallbackStart, end, 2500);
      if (fallbackEvents.length > 0) {
        historyCache.set(safeDays, { data: fallbackEvents, fetchedAt: now });
        return fallbackEvents;
      }
    } catch {
      // Fall back to stale cache if available
    }
  }

  return cached?.data ?? [];
}

export function mergeKandilliAndAfad(
  kandilli: EarthquakeEvent[],
  afad: EarthquakeEvent[],
): { merged: EarthquakeEvent[]; matchedCount: number } {
  const merged: EarthquakeEvent[] = [];
  const usedAfadIndices = new Set<number>();
  let matchedCount = 0;

  // Match each Kandilli event against AFAD events within +-50s and <=40km
  for (const kEvent of kandilli) {
    let bestIdx = -1;
    let bestScore = Infinity;

    for (let i = 0; i < afad.length; i += 1) {
      if (usedAfadIndices.has(i)) continue;
      const aEvent = afad[i];
      const dtSec = Math.abs(kEvent.timestamp - aEvent.timestamp) / 1000;
      if (dtSec > 55) continue;

      const distKm = haversineKm(kEvent.latitude, kEvent.longitude, aEvent.latitude, aEvent.longitude);
      if (distKm > 40) continue;

      const score = dtSec + distKm * 1.5;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx !== -1) {
      usedAfadIndices.add(bestIdx);
      matchedCount += 1;
      const aEvent = afad[bestIdx];
      const preferredMag = Number(((kEvent.magnitude + aEvent.magnitude) / 2).toFixed(1));
      merged.push({
        ...kEvent,
        id: `both_${kEvent.kandilliId || kEvent.timestamp}_${aEvent.afadId || ''}`,
        afadId: aEvent.afadId,
        source: 'BOTH' as SeismicSource,
        magnitude: Math.max(kEvent.magnitude, aEvent.magnitude) >= preferredMag ? kEvent.magnitude : preferredMag,
        kandilliMag: kEvent.magnitude,
        kandilliDepth: kEvent.depthKm,
        afadMag: aEvent.magnitude,
        afadDepth: aEvent.depthKm,
        province: aEvent.province && aEvent.province !== 'Çevre Bölge' ? aEvent.province : kEvent.province,
        district: aEvent.district,
        energyJoules: computeEnergyJoules(Math.max(kEvent.magnitude, aEvent.magnitude)),
      });
    } else {
      merged.push(kEvent);
    }
  }

  for (let i = 0; i < afad.length; i += 1) {
    if (!usedAfadIndices.has(i)) {
      merged.push(afad[i]);
    }
  }

  merged.sort((a, b) => b.timestamp - a.timestamp);
  return { merged, matchedCount };
}
