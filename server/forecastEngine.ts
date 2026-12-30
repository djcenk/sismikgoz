import { SEISMIC_REGIONS, TURKEY_FAULT_SEGMENTS } from '../src/data/turkeyFaults.ts';
import type {
  EarthquakeEvent,
  ForecastResponse,
  GutenbergRichterPoint,
  RegionalForecast,
  RiskGridCell,
  RiskLevel,
  SequenceEvaluation,
  SourceHealth,
  SwarmAlert,
  TimeSeriesBucket,
} from '../src/types/seismic.ts';
import { formatIstanbulTime, haversineKm } from './seismicService.ts';
import { isCriticalActivity } from './criticalRules.ts';
import { syncCriticalSurgeVerification } from './surgeVerificationLog.ts';
import { CLUSTER_FOCUS_DIAMETER_KM, CLUSTER_FOCUS_RADIUS_KM } from './clusterFocus.ts';

function pointToSegmentKm(
  lat: number,
  lon: number,
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const cosLat = Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180);
  const kx = 111.32 * cosLat;
  const ky = 110.574;

  const px = (lon - lon1) * kx;
  const py = (lat - lat1) * ky;
  const dx = (lon2 - lon1) * kx;
  const dy = (lat2 - lat1) * ky;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) return Math.hypot(px, py);
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq));
  const projX = t * dx;
  const projY = t * dy;
  return Math.hypot(px - projX, py - projY);
}

function minFaultProximity(lat: number, lon: number): { distKm: number; weightedScore: number } {
  let minDist = Infinity;
  let maxScore = 0;

  for (const seg of TURKEY_FAULT_SEGMENTS) {
    for (let i = 0; i < seg.coordinates.length - 1; i += 1) {
      const [lat1, lon1] = seg.coordinates[i];
      const [lat2, lon2] = seg.coordinates[i + 1];
      const d = pointToSegmentKm(lat, lon, lat1, lon1, lat2, lon2);
      if (d < minDist) minDist = d;
      const slipFactor = 0.72 + Math.min(0.45, seg.slipRateMmYr / 45);
      const score = Math.exp(-d / 34) * slipFactor;
      if (score > maxScore) maxScore = score;
    }
  }

  return { distKm: minDist, weightedScore: Math.min(1, maxScore) };
}

export function estimateGutenbergRichter(events: EarthquakeEvent[]): {
  bValue: number;
  aValue: number;
  mc: number;
  points: GutenbergRichterPoint[];
} {
  if (events.length < 15) {
    return { bValue: 1.0, aValue: 3.0, mc: 1.8, points: [] };
  }

  const binMap = new Map<number, number>();
  for (const ev of events) {
    const bin = Math.round(ev.magnitude * 10) / 10;
    binMap.set(bin, (binMap.get(bin) || 0) + 1);
  }

  let peakBin = 1.6;
  let peakCount = -1;
  for (const [bin, count] of binMap.entries()) {
    if (bin >= 1.0 && bin <= 3.2 && count > peakCount) {
      peakCount = count;
      peakBin = bin;
    }
  }

  const mc = Number(Math.min(2.6, Math.max(1.2, peakBin + 0.2)).toFixed(1));
  const completeEvents = events.filter((e) => e.magnitude >= mc - 0.001);

  let bValue = 1.0;
  if (completeEvents.length >= 12) {
    const meanMag =
      completeEvents.reduce((sum, e) => sum + e.magnitude, 0) / completeEvents.length;
    const denom = meanMag - (mc - 0.05);
    if (denom > 0.12) {
      bValue = Math.LOG10E / denom;
    }
  }
  bValue = Number(Math.min(1.55, Math.max(0.58, bValue)).toFixed(2));

  const nAboveMc = Math.max(1, completeEvents.length);
  const aValue = Number((Math.log10(nAboveMc) + bValue * mc).toFixed(2));

  const mags: number[] = [];
  for (let m = 1.0; m <= 6.0; m = Math.round((m + 0.2) * 10) / 10) {
    const inc = events.filter((e) => e.magnitude >= m - 0.1 && e.magnitude < m + 0.1).length;
    const cum = events.filter((e) => e.magnitude >= m - 0.001).length;
    if (cum > 0 || m <= 4.6) {
      mags.push(m);
    } else if (inc === 0 && cum === 0 && m > 4.6) {
      break;
    }
  }

  const points: GutenbergRichterPoint[] = mags.map((m) => {
    const incrementalCount = events.filter(
      (e) => e.magnitude >= m - 0.1 && e.magnitude < m + 0.1,
    ).length;
    const cumulativeCount = events.filter((e) => e.magnitude >= m - 0.001).length;
    const predictedCumulative = Number(Math.pow(10, aValue - bValue * m).toFixed(2));
    return {
      mag: m,
      incrementalCount,
      cumulativeCount,
      predictedCumulative,
    };
  });

  return { bValue, aValue, mc, points };
}

export function detectSwarms(
  recentEvents: EarthquakeEvent[],
  catalogEvents: EarthquakeEvent[],
  nowMs: number,
  radiusKm = CLUSTER_FOCUS_RADIUS_KM,
): SwarmAlert[] {
  const oneDayMs = 24 * 60 * 60 * 1000;
  const threeDaysMs = 72 * 60 * 60 * 1000;

  const events24h = recentEvents.filter((e) => nowMs - e.timestamp <= oneDayMs);
  const events72h = recentEvents.filter((e) => nowMs - e.timestamp <= threeDaysMs);
  const seedRadiusKm = Math.min(radiusKm, Math.max(20, radiusKm * 0.88));
  const baselineRadiusKm = radiusKm;
  const localCatalogRadiusKm = radiusKm;

  // Also include significant M >= 3.8 events or spatial clusters
  const visited = new Set<string>();
  const rawClusters: EarthquakeEvent[][] = [];

  for (const seed of events24h) {
    if (visited.has(seed.id)) continue;
    const cluster: EarthquakeEvent[] = [];
    for (const candidate of events24h) {
      if (haversineKm(seed.latitude, seed.longitude, candidate.latitude, candidate.longitude) <= seedRadiusKm) {
        cluster.push(candidate);
      }
    }
    if (cluster.length >= 4 || (cluster.length >= 2 && cluster.some((c) => c.magnitude >= 3.8))) {
      for (const c of cluster) visited.add(c.id);
      rawClusters.push(cluster);
    }
  }

  // Fallback check on 72h window if fewer than 2 clusters found
  if (rawClusters.length < 2) {
    for (const seed of events72h) {
      if (visited.has(seed.id)) continue;
      const cluster72 = events72h.filter(
        (c) => haversineKm(seed.latitude, seed.longitude, c.latitude, c.longitude) <= seedRadiusKm * 0.92,
      );
      if (cluster72.length >= 6) {
        for (const c of cluster72) visited.add(c.id);
        rawClusters.push(cluster72);
      }
    }
  }

  const alerts: SwarmAlert[] = [];

  for (let idx = 0; idx < rawClusters.length; idx += 1) {
    const cluster = rawClusters[idx];
    const centerLat = cluster.reduce((s, e) => s + e.latitude, 0) / cluster.length;
    const centerLon = cluster.reduce((s, e) => s + e.longitude, 0) / cluster.length;

    const cluster24h = events24h.filter(
      (e) => haversineKm(centerLat, centerLon, e.latitude, e.longitude) <= radiusKm,
    );
    const cluster72h = events72h.filter(
      (e) => haversineKm(centerLat, centerLon, e.latitude, e.longitude) <= radiusKm,
    );

    const baselineWindowEvents = catalogEvents.filter(
      (e) =>
        nowMs - e.timestamp > oneDayMs &&
        haversineKm(centerLat, centerLon, e.latitude, e.longitude) <= baselineRadiusKm,
    );

    const oldestBaseline =
      baselineWindowEvents.length > 0
        ? Math.max(
            7,
            (nowMs - oneDayMs - Math.min(...baselineWindowEvents.map((e) => e.timestamp))) / oneDayMs,
          )
        : 29;
    const baselineDailyAvg = Math.max(0.25, baselineWindowEvents.length / oldestBaseline);

    const effective24h = cluster24h.length > 0 ? cluster24h.length : Math.round(cluster72h.length / 3);
    const rateRatio = Number((effective24h / baselineDailyAvg).toFixed(2));
    const zScore = Number(
      ((effective24h - baselineDailyAvg) / Math.sqrt(Math.max(0.3, baselineDailyAvg))).toFixed(2),
    );

    const maxMagnitude = Math.max(...cluster72h.map((e) => e.magnitude));
    const avgDepthKm = Number(
      (cluster72h.reduce((s, e) => s + e.depthKm, 0) / Math.max(1, cluster72h.length)).toFixed(1),
    );

    const energy24 = cluster24h.reduce((s, e) => s + e.energyJoules, 0);
    const baselineEnergyDaily = Math.max(
      1e9,
      baselineWindowEvents.reduce((s, e) => s + e.energyJoules, 0) / oldestBaseline,
    );
    const energyRatio = Number((energy24 / baselineEnergyDaily).toFixed(2));

    const localCat = catalogEvents.filter(
      (e) => haversineKm(centerLat, centerLon, e.latitude, e.longitude) <= localCatalogRadiusKm,
    );
    const bValueLocal =
      localCat.length >= 18 ? estimateGutenbergRichter(localCat).bValue : null;

    if (zScore < 2.0 && maxMagnitude < 3.6) {
      continue;
    }

    const provinceCounts = new Map<string, number>();
    for (const e of cluster72h) {
      if (e.province && e.province !== 'Çevre Bölge') {
        provinceCounts.set(e.province, (provinceCounts.get(e.province) || 0) + 1);
      }
    }
    const topProvince =
      [...provinceCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || cluster[0].province;

    const memberExtentKm = Math.max(
      ...cluster.map((e) => haversineKm(centerLat, centerLon, e.latitude, e.longitude)),
    );
    const clusterRadiusKm = Number(Math.max(5, memberExtentKm).toFixed(1));

    let severity: 'KRİTİK' | 'YÜKSEK' | 'ORTA' = 'ORTA';
    if (
      isCriticalActivity({
        zScore,
        rateRatio,
        count24h: cluster24h.length,
        maxMagnitude,
        baselineDailyAvg,
      })
    ) {
      severity = 'KRİTİK';
    } else if (zScore >= 2.2 || maxMagnitude >= 3.8 || cluster24h.length >= 7) {
      severity = 'YÜKSEK';
    }

    const sortedRecent = [...cluster72h].sort((a, b) => b.timestamp - a.timestamp).slice(0, 8);
    const regionName = `${topProvince} Kümesi`;
    const summary = `Son 24 saatte ${cluster24h.length} deprem kaydedildi (30g günlük ortalama ${baselineDailyAvg.toFixed(1)}). Aktivite hızı normalin ${rateRatio.toFixed(1)} katı, en büyük M ${maxMagnitude.toFixed(1)}.`;

    alerts.push({
      id: `swarm_${topProvince}_${centerLat.toFixed(1)}_${centerLon.toFixed(1)}`,
      regionName,
      province: topProvince,
      centerLat: Number(centerLat.toFixed(4)),
      centerLon: Number(centerLon.toFixed(4)),
      radiusKm: Number(Math.max(radiusKm, clusterRadiusKm).toFixed(1)),
      clusterRadiusKm,
      severity,
      eventCount24h: cluster24h.length,
      eventCount72h: cluster72h.length,
      baselineDailyAvg: Number(baselineDailyAvg.toFixed(2)),
      rateRatio,
      zScore,
      maxMagnitude: Number(maxMagnitude.toFixed(1)),
      avgDepthKm,
      bValueLocal,
      energyRatio,
      detectedAt: formatIstanbulTime(sortedRecent[0]?.timestamp || nowMs),
      summary,
      recentEvents: sortedRecent,
    });
  }

  // Deduplicate nearby swarms within ~diameter
  const dedupKm = Math.max(25, radiusKm * 0.75);
  const deduped: SwarmAlert[] = [];
  alerts.sort((a, b) => b.zScore - a.zScore || b.maxMagnitude - a.maxMagnitude);
  for (const al of alerts) {
    if (!deduped.some((d) => haversineKm(d.centerLat, d.centerLon, al.centerLat, al.centerLon) < dedupKm)) {
      deduped.push(al);
    }
  }

  return deduped.slice(0, 6);
}

function isInsideTurkeyMask(lat: number, lon: number, swarms: SwarmAlert[]): boolean {
  if (lat < 35.4 || lat > 42.3 || lon < 24.4 || lon > 44.8) return false;
  // Allow border-zone active swarms outside core lon >= 25.6
  if (lon < 25.6) {
    return swarms.some((sw) => haversineKm(lat, lon, sw.centerLat, sw.centerLon) <= 95);
  }
  if (lat > 41.9 && (lon < 27.0 || lon > 42.0)) return false;
  if (lat < 36.1 && lon > 37.0) return false;
  return true;
}

function buildRiskGrid(
  catalogEvents: EarthquakeEvent[],
  swarms: SwarmAlert[],
  regionalForecasts: RegionalForecast[],
  windowDays: number,
  nowMs: number,
): RiskGridCell[] {
  const cells: RiskGridCell[] = [];
  const threeDaysMs = 72 * 60 * 60 * 1000;
  const recentStrong = catalogEvents.filter(
    (e) => nowMs - e.timestamp <= threeDaysMs && e.magnitude >= 2.2,
  );

  // Sample grid every 0.42 deg lat x 0.48 deg lon for smooth responsive rendering
  for (let lat = 35.6; lat <= 42.1; lat = Number((lat + 0.42).toFixed(2))) {
    for (let lon = 24.4; lon <= 44.6; lon = Number((lon + 0.48).toFixed(2))) {
      if (!isInsideTurkeyMask(lat, lon, swarms)) continue;

      const fault = minFaultProximity(lat, lon);

      // Historical spatial KDE weighted by magnitude energy factor
      let kdeRaw = 0;
      let localCountM25 = 0;
      for (const ev of catalogEvents) {
        if (Math.abs(ev.latitude - lat) > 1.3 || Math.abs(ev.longitude - lon) > 1.6) continue;
        const d = haversineKm(lat, lon, ev.latitude, ev.longitude);
        if (d > 110) continue;
        const w = Math.pow(10, 0.48 * (ev.magnitude - 1.5));
        kdeRaw += w * Math.exp(-(d * d) / (2 * 45 * 45));
        if (ev.magnitude >= 2.5 && d <= 85) localCountM25 += 1;
      }

      const historicalDensity = Math.min(1, Math.log10(1 + kdeRaw) / 2.25);

      let swarmBoost = 0;
      for (const sw of swarms) {
        const d = haversineKm(lat, lon, sw.centerLat, sw.centerLon);
        if (d < 105) {
          const sevW = sw.severity === 'KRİTİK' ? 1.0 : sw.severity === 'YÜKSEK' ? 0.72 : 0.45;
          swarmBoost = Math.max(swarmBoost, sevW * Math.exp(-(d * d) / (2 * 48 * 48)));
        }
      }

      let recentSpike = 0;
      for (const ev of recentStrong) {
        const d = haversineKm(lat, lon, ev.latitude, ev.longitude);
        if (d < 80) {
          recentSpike = Math.max(
            recentSpike,
            Math.min(1, (ev.magnitude - 1.8) / 3.2) * Math.exp(-d / 45),
          );
        }
      }

      // Inherit nearest region's b-value stress
      let nearestRegion = regionalForecasts[0];
      let nearestRegDist = Infinity;
      for (const reg of regionalForecasts) {
        const d = haversineKm(lat, lon, reg.centerLat, reg.centerLon);
        if (d < nearestRegDist) {
          nearestRegDist = d;
          nearestRegion = reg;
        }
      }
      const bStress =
        nearestRegion && nearestRegDist < 120
          ? Math.max(0, Math.min(1, (1.12 - nearestRegion.bValue) / 0.45))
          : 0.25;

      const rawScore =
        100 *
        (0.36 * fault.weightedScore +
          0.32 * historicalDensity +
          0.20 * Math.max(swarmBoost, recentSpike * 0.8) +
          0.12 * bStress);

      const riskScore = Number(Math.min(99, Math.max(6, rawScore)).toFixed(1));
      if (riskScore < 18 && fault.distKm > 120 && swarmBoost < 0.15) continue;

      const dailyRateM25 = (localCountM25 / Math.max(7, windowDays)) * (1 + swarmBoost * 1.4);
      const bLocal = nearestRegion ? nearestRegion.bValue : 0.95;
      const rateM4 = dailyRateM25 * Math.pow(10, -bLocal * (4.0 - 2.5));
      const rateM5 = dailyRateM25 * Math.pow(10, -bLocal * (5.0 - 2.5));

      const probM4_7d = Number(((1 - Math.exp(-rateM4 * 7)) * 100).toFixed(1));
      const probM5_30d = Number(((1 - Math.exp(-rateM5 * 30)) * 100).toFixed(1));

      cells.push({
        lat,
        lon,
        riskScore,
        historicalDensity: Number((historicalDensity * 100).toFixed(1)),
        faultProximityScore: Number((fault.weightedScore * 100).toFixed(1)),
        swarmBoost: Number((swarmBoost * 100).toFixed(1)),
        bValueStress: Number((bStress * 100).toFixed(1)),
        probM4_7d: Math.min(96, Math.max(0.2, probM4_7d)),
        probM5_30d: Math.min(85, Math.max(0.1, probM5_30d)),
      });
    }
  }

  return cells;
}

function buildRegionalForecasts(
  catalogEvents: EarthquakeEvent[],
  swarms: SwarmAlert[],
  windowDays: number,
  nowMs: number,
  radiusKm = CLUSTER_FOCUS_RADIUS_KM,
): RegionalForecast[] {
  const oneDayMs = 24 * 60 * 60 * 1000;
  const sevenDaysMs = 7 * oneDayMs;
  const thirtyDaysMs = 30 * oneDayMs;
  const diameterKm = Math.round(radiusKm * 2);

  const dynamicSwarmRegions = swarms
    .filter(
      (sw) =>
        !SEISMIC_REGIONS.some(
          (reg) => haversineKm(reg.centerLat, reg.centerLon, sw.centerLat, sw.centerLon) <= radiusKm + 15,
        ),
    )
    .map((sw) => ({
      id: sw.id,
      name: sw.regionName,
      faultSystem: 'Aktif Sismik Küme (Dinamik Odak)',
      centerLat: sw.centerLat,
      centerLon: sw.centerLon,
      radiusKm,
      tectonicWeight: 1.05,
      faultMechanism: 'Bölgesel kabuk kırılması / kümeleşme',
      faultSlipMmYr: 6,
      tectonicMaxMagMin: 6.2,
      tectonicMaxMagMax: 6.7,
      isDynamicSwarm: true,
    }));

  const allTargetRegions = [
    ...SEISMIC_REGIONS.map((r) => ({ ...r, radiusKm, isDynamicSwarm: false })),
    ...dynamicSwarmRegions,
  ];

  const forecasts: RegionalForecast[] = allTargetRegions.map((reg) => {
    const regionEvents = catalogEvents.filter(
      (e) => haversineKm(reg.centerLat, reg.centerLon, e.latitude, e.longitude) <= reg.radiusKm,
    );

    const events24hList = regionEvents.filter((e) => nowMs - e.timestamp <= oneDayMs);
    const events7dList = regionEvents.filter((e) => nowMs - e.timestamp <= sevenDaysMs);
    const events30dList = regionEvents.filter((e) => nowMs - e.timestamp <= thirtyDaysMs);

    const events24h = events24hList.length;
    const events7d = events7dList.length;
    const events30d = events30dList.length;
    const maxMag30d =
      events30dList.length > 0 ? Math.max(...events30dList.map((e) => e.magnitude)) : 0;

    const gr = estimateGutenbergRichter(regionEvents);
    const avgDailyBaseline = Math.max(0.4, regionEvents.length / Math.max(7, windowDays));
    const staLtaRatio = Number((events24h / avgDailyBaseline).toFixed(2));

    const prev6dAvg = Math.max(0.3, (events7d - events24h) / 6);
    let trend: 'ARTIŞTA' | 'STABİL' | 'AZALIŞTA' = 'STABİL';
    if (events24h > prev6dAvg * 1.35 && events24h >= 3) {
      trend = 'ARTIŞTA';
    } else if (events24h < prev6dAvg * 0.65 && prev6dAvg >= 2) {
      trend = 'AZALIŞTA';
    }

    const activeSwarmInRegion = swarms.some(
      (sw) => haversineKm(reg.centerLat, reg.centerLon, sw.centerLat, sw.centerLon) <= reg.radiusKm,
    );

    // Gutenberg-Richter Poisson forecast from empirical rate above Mc
    const completeEvents = regionEvents.filter((e) => e.magnitude >= gr.mc - 0.001);
    const dailyRateMc = completeEvents.length / Math.max(7, windowDays);
    const activityMultiplier = 0.85 + Math.min(0.65, staLtaRatio * 0.22);

    const lambdaM35Daily =
      dailyRateMc * Math.pow(10, -gr.bValue * Math.max(0, 3.5 - gr.mc)) * activityMultiplier;
    const lambdaM45Daily =
      dailyRateMc * Math.pow(10, -gr.bValue * Math.max(0, 4.5 - gr.mc)) * activityMultiplier;
    const lambdaM50Daily =
      dailyRateMc * Math.pow(10, -gr.bValue * Math.max(0, 5.0 - gr.mc)) * activityMultiplier;

    const probM35_7d = Number(
      Math.min(98, Math.max(1.2, (1 - Math.exp(-lambdaM35Daily * 7)) * 100)).toFixed(1),
    );
    const probM45_7d = Number(
      Math.min(92, Math.max(0.4, (1 - Math.exp(-lambdaM45Daily * 7)) * 100)).toFixed(1),
    );
    const probM50_30d = Number(
      Math.min(86, Math.max(0.3, (1 - Math.exp(-lambdaM50Daily * 30)) * 100)).toFixed(1),
    );

    const bStressComponent = Math.max(0, Math.min(30, (1.15 - gr.bValue) * 65));
    const rateComponent = Math.min(28, staLtaRatio * 10);
    const energyComponent = Math.min(24, maxMag30d * 4.5);
    const swarmBonus = activeSwarmInRegion ? 14 : 0;

    const riskScore = Number(
      Math.min(
        98,
        Math.max(14, (bStressComponent + rateComponent + energyComponent + swarmBonus) * reg.tectonicWeight),
      ).toFixed(1),
    );

    let riskLevel: RiskLevel = 'DÜŞÜK';
    if (riskScore >= 72) riskLevel = 'KRİTİK';
    else if (riskScore >= 52) riskLevel = 'YÜKSEK';
    else if (riskScore >= 32) riskLevel = 'ORTA';

    const energyReleasedMJ24h = Number(
      (events24hList.reduce((s, e) => s + e.energyJoules, 0) / 1e6).toFixed(2),
    );

    const avgDepthKm =
      regionEvents.length > 0
        ? Number(
            (
              regionEvents.reduce((s, e) => s + e.depthKm, 0) / regionEvents.length
            ).toFixed(1),
          )
        : 10.0;

    // Short-term (30-day) statistical upper magnitude expectation via G-R scaling
    const gr30dCeiling =
      dailyRateMc > 0
        ? gr.mc + Math.log10(Math.max(1, dailyRateMc * 30 * activityMultiplier)) / gr.bValue
        : 2.8;
    const shortTermMaxMagEst = Number(
      Math.min(
        reg.tectonicMaxMagMax - 0.5,
        Math.max(maxMag30d + (staLtaRatio >= 1.8 ? 0.6 : 0.3), gr30dCeiling + 0.4, 3.2),
      ).toFixed(1),
    );

    const toIntensity = (mag: number, depthKm: number): string => {
      const effectiveMag = depthKm < 10 ? mag + 0.25 : depthKm > 22 ? mag - 0.3 : mag;
      if (effectiveMag >= 7.0) return 'IX – X (Çok Yıkıcı)';
      if (effectiveMag >= 6.3) return 'VIII – IX (Yıkıcı / Ağır Hasar)';
      if (effectiveMag >= 5.6) return 'VII – VIII (Hasar Yapıcı)';
      if (effectiveMag >= 4.9) return 'VI – VII (Güçlü / Hafif Hasar)';
      if (effectiveMag >= 4.1) return 'V – VI (Kuvvetli Hissedilen)';
      if (effectiveMag >= 3.3) return 'IV – V (Orta Hissedilen)';
      return 'II – III (Hafif / Aletsel)';
    };

    // Foreshock / Mainshock-Aftershock Sequence Analysis (USGS Reasenberg-Jones + Omori-Utsu + Energy Discharge)
    const fourteenDaysMs = 14 * oneDayMs;
    const recent14dEvents = regionEvents.filter((e) => nowMs - e.timestamp <= fourteenDaysMs);
    const peakEvent =
      recent14dEvents.length > 0
        ? recent14dEvents.reduce((best, cur) =>
            cur.magnitude > best.magnitude ? cur : best,
          )
        : null;

    let sequenceEvaluation: SequenceEvaluation;

    if (peakEvent && peakEvent.magnitude >= 4.0) {
      const peakMag = Number(peakEvent.magnitude.toFixed(1));
      const hoursSincePeak = Number(
        Math.max(0.25, (nowMs - peakEvent.timestamp) / 3_600_000).toFixed(1),
      );
      const aftershocks = recent14dEvents.filter(
        (e) => e.timestamp > peakEvent.timestamp && e.id !== peakEvent.id,
      );
      const aftershockCount = aftershocks.length;

      // Energy released by peakEvent vs tectonic fault segment minimum capacity (log scale: 10^(1.5*dM))
      const energyDischargePct = Number(
        Math.min(
          100,
          Math.pow(10, 1.5 * (peakMag - reg.tectonicMaxMagMin)) * 100,
        ).toFixed(1),
      );

      // Omori decay vs escalation check
      let omoriTrend: SequenceEvaluation['omoriTrend'] = 'DEVAM_EDİYOR';
      if (hoursSincePeak >= 10 && aftershockCount >= 3) {
        const last6hRate =
          aftershocks.filter((e) => nowMs - e.timestamp <= 6 * 3_600_000).length / 6;
        const earlierWindowHours = Math.max(1, Math.min(hoursSincePeak - 6, 42));
        const earlierRate =
          aftershocks.filter(
            (e) =>
              nowMs - e.timestamp > 6 * 3_600_000 &&
              nowMs - e.timestamp <= 48 * 3_600_000,
          ).length / earlierWindowHours;

        if (last6hRate > Math.max(0.25, earlierRate * 1.35)) {
          omoriTrend = 'ARTIYOR';
        } else if (last6hRate <= earlierRate * 0.85) {
          omoriTrend = 'SÖNÜMLENİYOR';
        } else {
          omoriTrend = 'DEVAM_EDİYOR';
        }
      } else if (hoursSincePeak > 72 && aftershockCount <= 1) {
        omoriTrend = 'SÖNÜMLENİYOR';
      }

      // USGS Reasenberg-Jones (1989) active continental crust baseline integral over [t1, t1 + 7] days
      const t1 = hoursSincePeak / 24;
      const t2 = t1 + 7;
      const aRJ = -1.67;
      const pRJ = 1.08;
      const cRJ = 0.05;
      const bRJ = Math.min(1.15, Math.max(0.75, gr.bValue));
      const omoriIntegral =
        (Math.pow(t2 + cRJ, 1 - pRJ) - Math.pow(t1 + cRJ, 1 - pRJ)) / (1 - pRJ);

      const productivityMultiplier =
        omoriTrend === 'ARTIYOR'
          ? 1.55
          : gr.bValue < 0.85
            ? 1.35
            : aftershockCount >= 10
              ? 1.2
              : 1.0;

      const expectedLarger =
        Math.pow(10, aRJ + bRJ * (peakMag - (peakMag + 0.1))) *
        omoriIntegral *
        productivityMultiplier;
      const probLargerNext7dPct = Number(
        Math.min(28, Math.max(1.5, (1 - Math.exp(-expectedLarger)) * 100)).toFixed(1),
      );

      const secondaryTarget = Math.max(4.0, peakMag - 0.8);
      const expectedSecondary =
        Math.pow(10, aRJ + bRJ * (peakMag - secondaryTarget)) *
        omoriIntegral *
        productivityMultiplier;
      const probSecondaryStrong7dPct = Number(
        Math.min(88, Math.max(4.0, (1 - Math.exp(-expectedSecondary)) * 100)).toFixed(1),
      );

      const isElevatedForeshockWatch =
        omoriTrend === 'ARTIYOR' || (gr.bValue < 0.85 && hoursSincePeak <= 72);

      const status: SequenceEvaluation['status'] = isElevatedForeshockWatch
        ? 'YÜKSEK_ÖNCÜ_DİKKAT'
        : 'NORMAL_ARTÇI_SEYİR';

      const verdictTitle = isElevatedForeshockWatch
        ? 'Yükseltilmiş Öncü ve Tetikleme Dikkati'
        : 'Olağan Ana Şok – Artçı Sönümlenme Seyri';

      const verdictSummary = isElevatedForeshockWatch
        ? `M ${peakMag.toFixed(1)} sarsıntısı fayın Mw ${reg.tectonicMaxMagMin.toFixed(1)}–${reg.tectonicMaxMagMax.toFixed(1)} kapasitesinin yalnızca %${energyDischargePct}'ini boşaltmıştır; düşük b-değeri veya artan artçı hızı nedeniyle sonraki 7 günde daha büyük (M > ${peakMag.toFixed(1)}) kırılma olasılığı %${probLargerNext7dPct} olarak hesaplanmaktadır.`
        : `M ${peakMag.toFixed(1)} sarsıntısı fayın Mw ${reg.tectonicMaxMagMin.toFixed(1)}–${reg.tectonicMaxMagMax.toFixed(1)} potansiyelinin yalnızca %${energyDischargePct}'ini boşalttığından uzun dönemli fay riski bitmiş değildir; ancak mevcut artçı sekansı Omori yasasına uygun seyretmektedir (%95 olasılıkla ana şok, %${probLargerNext7dPct} Reasenberg-Jones öncü ihtimali).`;

      sequenceEvaluation = {
        hasRecentSignificantEvent: true,
        peakMagnitude: peakMag,
        peakTimeStr: peakEvent.localTimeStr,
        hoursSincePeak,
        aftershockCount,
        energyDischargePct,
        omoriTrend,
        probLargerNext7dPct,
        probSecondaryStrong7dPct,
        status,
        verdictTitle,
        verdictSummary,
      };
    } else {
      sequenceEvaluation = {
        hasRecentSignificantEvent: false,
        peakMagnitude: Number(maxMag30d.toFixed(1)),
        peakTimeStr: null,
        hoursSincePeak: null,
        aftershockCount: 0,
        energyDischargePct: 0,
        omoriTrend: 'YOK',
        probLargerNext7dPct: probM45_7d,
        probSecondaryStrong7dPct: probM35_7d,
        status: 'OLAĞAN_SİSMİSİTE',
        verdictTitle: 'Olağan Arka Plan Sismisitesi',
        verdictSummary:
          `Son 14 günde bu ${diameterKm} km çaplı havzada M ≥ 4.0 düzeyinde belirgin bir ana şok–artçı sekansı kaydedilmemiştir; bölgesel stres değerlendirmesi arka plan Gutenberg-Richter hızıyla izlenmektedir.`,
      };
    }

    return {
      regionId: reg.id,
      name: reg.name,
      faultSystem: reg.faultSystem,
      centerLat: reg.centerLat,
      centerLon: reg.centerLon,
      radiusKm: reg.radiusKm,
      events24h,
      events7d,
      events30d,
      maxMag30d: Number(maxMag30d.toFixed(1)),
      bValue: gr.bValue,
      aValue: gr.aValue,
      mc: gr.mc,
      staLtaRatio,
      riskScore,
      riskLevel,
      probM35_7d,
      probM45_7d,
      probM50_30d,
      energyReleasedMJ24h,
      trend,
      avgDepthKm,
      faultMechanism: reg.faultMechanism,
      faultSlipMmYr: reg.faultSlipMmYr,
      tectonicMaxMagMin: reg.tectonicMaxMagMin,
      tectonicMaxMagMax: reg.tectonicMaxMagMax,
      shortTermMaxMagEst,
      shortTermIntensity: toIntensity(shortTermMaxMagEst, avgDepthKm),
      tectonicMaxIntensity: toIntensity(reg.tectonicMaxMagMax, avgDepthKm),
      isDynamicSwarm: reg.isDynamicSwarm,
      sequenceEvaluation,
    };
  });

  forecasts.sort((a, b) => b.riskScore - a.riskScore);
  return forecasts;
}

function buildTimeSeries(
  events: EarthquakeEvent[],
  nowMs: number,
  windowDays: number,
): { hourlySeries: TimeSeriesBucket[]; dailySeries: TimeSeriesBucket[] } {
  const hourMs = 60 * 60 * 1000;
  const dayMs = 24 * hourMs;

  // Last 48 hours hourly
  const hourlyBuckets: TimeSeriesBucket[] = [];
  const endHour = Math.floor(nowMs / hourMs) * hourMs;
  const hourlyBaseline = Math.max(1, events.length / Math.max(24, windowDays * 24));

  for (let i = 47; i >= 0; i -= 1) {
    const start = endHour - i * hourMs;
    const end = start + hourMs;
    const slice = events.filter((e) => e.timestamp >= start && e.timestamp < end);
    const label = new Intl.DateTimeFormat('tr-TR', {
      timeZone: 'Europe/Istanbul',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(start));

    hourlyBuckets.push({
      label,
      timestamp: start,
      count: slice.length,
      kandilliCount: slice.filter((e) => e.source === 'KANDILLI' || e.source === 'BOTH').length,
      afadCount: slice.filter((e) => e.source === 'AFAD' || e.source === 'BOTH').length,
      maxMag: slice.length > 0 ? Math.max(...slice.map((e) => e.magnitude)) : 0,
      energyMJ: Number((slice.reduce((s, e) => s + e.energyJoules, 0) / 1e6).toFixed(2)),
      baselineAvg: Number(hourlyBaseline.toFixed(2)),
    });
  }

  // Daily series up to windowDays (max 30 days shown)
  const daysToShow = Math.min(30, Math.max(7, windowDays));
  const dailyBuckets: TimeSeriesBucket[] = [];
  const endDay = Math.floor(nowMs / dayMs) * dayMs;
  const dailyBaseline = Math.max(1, events.length / Math.max(7, windowDays));

  for (let i = daysToShow - 1; i >= 0; i -= 1) {
    const start = endDay - i * dayMs;
    const end = start + dayMs;
    const slice = events.filter((e) => e.timestamp >= start && e.timestamp < end);
    const label = new Intl.DateTimeFormat('tr-TR', {
      timeZone: 'Europe/Istanbul',
      day: '2-digit',
      month: '2-digit',
    }).format(new Date(start));

    dailyBuckets.push({
      label,
      timestamp: start,
      count: slice.length,
      kandilliCount: slice.filter((e) => e.source === 'KANDILLI' || e.source === 'BOTH').length,
      afadCount: slice.filter((e) => e.source === 'AFAD' || e.source === 'BOTH').length,
      maxMag: slice.length > 0 ? Math.max(...slice.map((e) => e.magnitude)) : 0,
      energyMJ: Number((slice.reduce((s, e) => s + e.energyJoules, 0) / 1e6).toFixed(2)),
      baselineAvg: Number(dailyBaseline.toFixed(1)),
    });
  }

  return { hourlySeries: hourlyBuckets, dailySeries: dailyBuckets };
}

export function mergeFullCatalog(
  mergedRecent: EarthquakeEvent[],
  historicalCatalog: EarthquakeEvent[],
  nowMs = Date.now(),
): EarthquakeEvent[] {
  const fourDaysAgo = nowMs - 4 * 24 * 60 * 60 * 1000;
  const olderCatalog = historicalCatalog.filter((e) => e.timestamp < fourDaysAgo);
  return [...mergedRecent, ...olderCatalog].sort((a, b) => b.timestamp - a.timestamp);
}

export function buildForecastSnapshot(params: {
  mergedRecent: EarthquakeEvent[];
  historicalCatalog: EarthquakeEvent[];
  kandilliCount: number;
  afadCount: number;
  matchedCount: number;
  lastUpdatedKandilli: string | null;
  lastUpdatedAfad: string | null;
  sourceHealth: SourceHealth;
  windowDays: number;
  diameterKm?: number;
}): ForecastResponse {
  const nowMs = Date.now();
  const {
    mergedRecent,
    historicalCatalog,
    kandilliCount,
    afadCount,
    matchedCount,
    lastUpdatedKandilli,
    lastUpdatedAfad,
    sourceHealth,
    windowDays,
    diameterKm = CLUSTER_FOCUS_DIAMETER_KM,
  } = params;
  const radiusKm = Number((diameterKm / 2).toFixed(1));

  // Combine historical AFAD catalog + mergedRecent (deduping recent 4 days by timestamp+coords)
  const fullCatalog = mergeFullCatalog(mergedRecent, historicalCatalog, nowMs);

  const oneDayAgo = nowMs - 24 * 60 * 60 * 1000;
  const recent24h = fullCatalog.filter((e) => e.timestamp >= oneDayAgo);

  const grGlobal = estimateGutenbergRichter(fullCatalog);
  const swarms = detectSwarms(mergedRecent, fullCatalog, nowMs, radiusKm);
  const { criticalSurgeWatches, criticalSurgeHits } = syncCriticalSurgeVerification({
    swarms,
    fullCatalog,
    nowMs,
    radiusKm,
  });
  const regionalForecasts = buildRegionalForecasts(fullCatalog, swarms, windowDays, nowMs, radiusKm);
  const riskGrid = buildRiskGrid(fullCatalog, swarms, regionalForecasts, windowDays, nowMs);
  const { hourlySeries, dailySeries } = buildTimeSeries(fullCatalog, nowMs, windowDays);

  const maxMagnitude =
    fullCatalog.length > 0 ? Math.max(...fullCatalog.map((e) => e.magnitude)) : 0;
  const totalEnergyMJ24h = Number(
    (recent24h.reduce((s, e) => s + e.energyJoules, 0) / 1e6).toFixed(2),
  );

  return {
    generatedAt: formatIstanbulTime(nowMs),
    windowDays,
    diameterKm,
    catalogStats: {
      totalEvents: fullCatalog.length,
      kandilliCount,
      afadCount,
      matchedCount,
      maxMagnitude: Number(maxMagnitude.toFixed(1)),
      eventsLast24h: recent24h.length,
      totalEnergyMJ24h,
      globalBValue: grGlobal.bValue,
      globalAValue: grGlobal.aValue,
      globalMc: grGlobal.mc,
      lastUpdatedKandilli,
      lastUpdatedAfad,
    },
    events: fullCatalog.slice(0, 650),
    swarms,
    riskGrid,
    regionalForecasts,
    gutenbergRichter: grGlobal.points,
    hourlySeries,
    dailySeries,
    sourceHealth,
    criticalSurgeWatches,
    criticalSurgeHits,
  };
}

export function assessCircleRisk(
  events: EarthquakeEvent[],
  swarms: SwarmAlert[],
  lat: number,
  lon: number,
  radiusKm: number,
  windowDays: number,
  nowMs: number,
): {
  riskScore: number;
  riskLevel: RiskLevel;
  trigger: EarthquakeEvent | null;
} {
  const oneDayMs = 24 * 60 * 60 * 1000;
  const thirtyDaysMs = 30 * oneDayMs;

  const zoneEvents = events.filter(
    (e) => haversineKm(lat, lon, e.latitude, e.longitude) <= radiusKm,
  );
  const events24h = zoneEvents.filter((e) => nowMs - e.timestamp <= oneDayMs);
  const events30d = zoneEvents.filter((e) => nowMs - e.timestamp <= thirtyDaysMs);
  const maxMag30d =
    events30d.length > 0 ? Math.max(...events30d.map((e) => e.magnitude)) : 0;

  const gr = estimateGutenbergRichter(zoneEvents);
  const avgDailyBaseline = Math.max(0.4, zoneEvents.length / Math.max(7, windowDays));
  const staLtaRatio = events24h.length / avgDailyBaseline;
  const activeSwarm = swarms.some(
    (sw) => haversineKm(lat, lon, sw.centerLat, sw.centerLon) <= radiusKm,
  );

  const bStressComponent = Math.max(0, Math.min(30, (1.15 - gr.bValue) * 65));
  const rateComponent = Math.min(28, staLtaRatio * 10);
  const energyComponent = Math.min(24, maxMag30d * 4.5);
  const swarmBonus = activeSwarm ? 14 : 0;

  const riskScore = Number(
    Math.min(
      98,
      Math.max(12, bStressComponent + rateComponent + energyComponent + swarmBonus),
    ).toFixed(1),
  );

  let riskLevel: RiskLevel = 'DÜŞÜK';
  if (riskScore >= 72) riskLevel = 'KRİTİK';
  else if (riskScore >= 52) riskLevel = 'YÜKSEK';
  else if (riskScore >= 32) riskLevel = 'ORTA';

  const trigger =
    events24h.length > 0
      ? [...events24h].sort((a, b) => b.magnitude - a.magnitude || b.timestamp - a.timestamp)[0]
      : events30d.length > 0
        ? [...events30d].sort((a, b) => b.magnitude - a.magnitude || b.timestamp - a.timestamp)[0]
        : null;

  return { riskScore, riskLevel, trigger };
}
