export type SeismicSource = 'KANDILLI' | 'AFAD' | 'BOTH';

export type AlertSeverity = 'KRİTİK' | 'YÜKSEK' | 'ORTA';

export type RiskLevel = 'KRİTİK' | 'YÜKSEK' | 'ORTA' | 'DÜŞÜK';

export interface EarthquakeEvent {
  id: string;
  kandilliId?: string;
  afadId?: string;
  source: SeismicSource;
  timestamp: number;
  isoDate: string;
  localTimeStr: string;
  latitude: number;
  longitude: number;
  depthKm: number;
  magnitude: number;
  magnitudeType: string;
  kandilliMag?: number;
  kandilliDepth?: number;
  afadMag?: number;
  afadDepth?: number;
  location: string;
  province: string;
  district?: string;
  quality?: string;
  energyJoules: number;
}

export interface SwarmAlert {
  id: string;
  regionName: string;
  province: string;
  centerLat: number;
  centerLon: number;
  radiusKm: number;
  /** Distance from the cluster center to its outermost member event. */
  clusterRadiusKm: number;
  severity: AlertSeverity;
  eventCount24h: number;
  eventCount72h: number;
  baselineDailyAvg: number;
  rateRatio: number;
  zScore: number;
  maxMagnitude: number;
  avgDepthKm: number;
  bValueLocal: number | null;
  energyRatio: number;
  detectedAt: string;
  summary: string;
  recentEvents: EarthquakeEvent[];
}

export interface RiskGridCell {
  lat: number;
  lon: number;
  riskScore: number;
  historicalDensity: number;
  faultProximityScore: number;
  swarmBoost: number;
  bValueStress: number;
  probM4_7d: number;
  probM5_30d: number;
}

export interface RegionalForecast {
  regionId: string;
  name: string;
  faultSystem: string;
  centerLat: number;
  centerLon: number;
  radiusKm: number;
  events24h: number;
  events7d: number;
  events30d: number;
  maxMag30d: number;
  bValue: number;
  aValue: number;
  mc: number;
  staLtaRatio: number;
  riskScore: number;
  riskLevel: RiskLevel;
  probM35_7d: number;
  probM45_7d: number;
  probM50_30d: number;
  energyReleasedMJ24h: number;
  trend: 'ARTIŞTA' | 'STABİL' | 'AZALIŞTA';
  avgDepthKm: number;
  faultMechanism: string;
  faultSlipMmYr: number;
  tectonicMaxMagMin: number;
  tectonicMaxMagMax: number;
  shortTermMaxMagEst: number;
  shortTermIntensity: string;
  tectonicMaxIntensity: string;
  isDynamicSwarm?: boolean;
  sequenceEvaluation: SequenceEvaluation;
}

export interface SequenceEvaluation {
  hasRecentSignificantEvent: boolean;
  peakMagnitude: number;
  peakTimeStr: string | null;
  hoursSincePeak: number | null;
  aftershockCount: number;
  energyDischargePct: number;
  omoriTrend: 'SÖNÜMLENİYOR' | 'DEVAM_EDİYOR' | 'ARTIYOR' | 'YOK';
  probLargerNext7dPct: number;
  probSecondaryStrong7dPct: number;
  status: 'YÜKSEK_ÖNCÜ_DİKKAT' | 'NORMAL_ARTÇI_SEYİR' | 'OLAĞAN_SİSMİSİTE';
  verdictTitle: string;
  verdictSummary: string;
}

export interface GutenbergRichterPoint {
  mag: number;
  incrementalCount: number;
  cumulativeCount: number;
  predictedCumulative: number;
}

export interface TimeSeriesBucket {
  label: string;
  timestamp: number;
  count: number;
  kandilliCount: number;
  afadCount: number;
  maxMag: number;
  energyMJ: number;
  baselineAvg: number;
}

export interface CatalogStats {
  totalEvents: number;
  kandilliCount: number;
  afadCount: number;
  matchedCount: number;
  maxMagnitude: number;
  eventsLast24h: number;
  totalEnergyMJ24h: number;
  globalBValue: number;
  globalAValue: number;
  globalMc: number;
  lastUpdatedKandilli: string | null;
  lastUpdatedAfad: string | null;
}

export interface SourceHealth {
  kandilli: boolean;
  afad: boolean;
  kandilliError?: string;
  afadError?: string;
}

export interface CriticalSurgeWatch {
  watchId: string;
  regionName: string;
  province: string;
  centerLat: number;
  centerLon: number;
  radiusKm: number;
  detectedAtMs: number;
  detectedAtStr: string;
  expiresAtMs: number;
  expiresAtStr: string;
  rateRatio: number;
  zScore: number;
  initialEventCount24h: number;
  initialMaxMag: number;
}

export interface CriticalSurgeHitLog {
  hitId: string;
  watchId: string;
  regionName: string;
  province: string;
  surgeDetectedAtMs: number;
  surgeDetectedAtStr: string;
  surgeRateRatio: number;
  surgeZScore: number;
  eventId: string;
  eventMagnitude: number;
  eventTimeMs: number;
  eventTimeStr: string;
  eventLocation: string;
  eventLatitude: number;
  eventLongitude: number;
  distanceKm: number;
  elapsedHours: number;
  loggedAtStr: string;
  sourceMode: 'CANLI' | 'GEÇMİŞ_TARAMA';
}

export interface RegionWatchRule {
  id: string;
  cityName: string;
  latitude: number;
  longitude: number;
  diameterKm: number;
  minMagnitude: number;
  notifyOnRiskChange: boolean;
  lastRiskScore?: number;
  lastRiskLevel?: RiskLevel;
}

export interface ForecastResponse {
  appVersion?: string;
  generatedAt: string;
  windowDays: number;
  diameterKm: number;
  catalogStats: CatalogStats;
  events: EarthquakeEvent[];
  swarms: SwarmAlert[];
  riskGrid: RiskGridCell[];
  regionalForecasts: RegionalForecast[];
  gutenbergRichter: GutenbergRichterPoint[];
  hourlySeries: TimeSeriesBucket[];
  dailySeries: TimeSeriesBucket[];
  sourceHealth: SourceHealth;
  criticalSurgeWatches: CriticalSurgeWatch[];
  criticalSurgeHits: CriticalSurgeHitLog[];
  recentNotifications?: AppNotification[];
}

export interface NotificationSettings {
  browserEnabled: boolean;
  soundEnabled: boolean;
  minMagnitude: number;
  swarmAlertsEnabled: boolean;
  riskChangeAlertsEnabled: boolean;
  pushoverEnabled: boolean;
  watchedProvinces: string[];
  regionWatches: RegionWatchRule[];
  hasPushoverUserKey?: boolean;
  hasPushoverAppToken?: boolean;
  pushoverUserKeyMasked?: string | null;
  pushoverAppTokenMasked?: string | null;
  usingEnvPushover?: boolean;
  lastPushoverStatus?: {
    ok: boolean;
    message: string;
    at: string;
  } | null;
}

export interface NotificationSettingsSavePayload extends NotificationSettings {
  pushoverUserKeyInput?: string;
  pushoverAppTokenInput?: string;
  clearPushoverCredentials?: boolean;
}

export interface AppNotification {
  id: string;
  type: 'EARTHQUAKE' | 'SWARM' | 'RISK_INCREASE' | 'RISK_DECREASE' | 'SURGE_HIT' | 'TEST';
  severity: AlertSeverity;
  title: string;
  message: string;
  timestamp: number;
  read: boolean;
  latitude?: number;
  longitude?: number;
  magnitude?: number;
  province?: string;
  pushoverSent?: boolean;
}
