import { ArrowDownRight, ArrowUpRight, Compass, Download, FileText, History, Minus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ForecastResponse, RegionalForecast, SwarmAlert } from '../types/seismic';
import ActivityTimelineChart from './ActivityTimelineChart';
import GutenbergRichterChart from './GutenbergRichterChart';
import SwarmAlertsView from './SwarmAlertsView';

interface ForecastModelsViewProps {
  data: ForecastResponse;
  onFocusRegion: (region: RegionalForecast) => void;
  onFocusSwarm: (swarm: SwarmAlert) => void;
  onFocusPoint: (lat: number, lon: number) => void;
}

function getRiskLabel(level: RegionalForecast['riskLevel']) {
  switch (level) {
    case 'KRİTİK':
      return { glyph: '✖', text: 'Kritik', cls: 'text-rose-500' };
    case 'YÜKSEK':
      return { glyph: '▲', text: 'Yüksek', cls: 'text-amber-500' };
    case 'ORTA':
      return { glyph: '●', text: 'Orta', cls: 'text-cyan-500' };
    default:
      return { glyph: '●', text: 'Düşük', cls: 'text-emerald-500' };
  }
}

function haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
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

export default function ForecastModelsView({
  data,
  onFocusRegion,
  onFocusSwarm,
  onFocusPoint,
}: ForecastModelsViewProps) {
  const [selectedRegionId, setSelectedRegionId] = useState<string>(
    () => data.regionalForecasts[0]?.regionId || '',
  );
  const reportRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (
      data.regionalForecasts.length > 0 &&
      !data.regionalForecasts.some((r) => r.regionId === selectedRegionId)
    ) {
      setSelectedRegionId(data.regionalForecasts[0].regionId);
    }
  }, [data.regionalForecasts, selectedRegionId]);

  const selectedRegion =
    data.regionalForecasts.find((r) => r.regionId === selectedRegionId) ||
    data.regionalForecasts[0] ||
    null;

  const handleSelectSwarmReport = (sw: SwarmAlert) => {
    const exactMatch = data.regionalForecasts.find((r) => r.regionId === sw.id);
    const nearestMatch =
      exactMatch ||
      data.regionalForecasts.find(
        (r) =>
          haversineDistanceKm(r.centerLat, r.centerLon, sw.centerLat, sw.centerLon) <=
          r.radiusKm + 15,
      );
    if (nearestMatch) {
      setSelectedRegionId(nearestMatch.regionId);
      setTimeout(() => {
        reportRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    }
  };

  return (
    <div className="space-y-6">
      {/* Unified Active Swarm Alerts Strip */}
      <SwarmAlertsView
        swarms={data.swarms}
        diameterKm={data.diameterKm}
        onFocusSwarm={onFocusSwarm}
        onSelectSwarmReport={handleSelectSwarmReport}
      />

      {/* Unified Regional Risk & Forecast Matrix */}
      <div className="rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Bölgesel Risk ve Tahmin Matrisi
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Ana fay havzaları ve aktif uyarı kümeleri ({data.diameterKm} km çap) · Detaylı yazılı rapor için bir satıra tıklayın
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {data.regionalForecasts.length} Bölge
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">Bölge / Fay Sistemi</th>
                <th className="py-3 px-4">Risk</th>
                <th className="py-3 px-4 text-right">24s / 30g</th>
                <th className="py-3 px-4">Eğilim & Hız</th>
                <th className="py-3 px-4 text-right">7g M≥4.5</th>
                <th className="py-3 px-4 text-right">Beklenen Maks.</th>
                <th className="py-3 px-4 text-right">Harita</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70 text-xs">
              {data.regionalForecasts.map((reg) => {
                const riskMeta = getRiskLabel(reg.riskLevel);
                const isSelected = selectedRegion?.regionId === reg.regionId;
                return (
                  <tr
                    key={reg.regionId}
                    onClick={() => setSelectedRegionId(reg.regionId)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-cyan-500/10 dark:bg-cyan-500/12'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                    }`}
                  >
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {reg.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {reg.faultSystem} · Maks M {reg.maxMag30d.toFixed(1)}
                        {reg.sequenceEvaluation?.hasRecentSignificantEvent && (
                          <span
                            className={`ml-1.5 font-mono tabular-nums ${
                              reg.sequenceEvaluation.status === 'YÜKSEK_ÖNCÜ_DİKKAT'
                                ? 'text-rose-500 font-medium'
                                : 'text-amber-500'
                            }`}
                          >
                            · 7g M&gt;{reg.sequenceEvaluation.peakMagnitude.toFixed(1)}: %{reg.sequenceEvaluation.probLargerNext7dPct}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className={`font-medium ${riskMeta.cls}`}>
                        {riskMeta.glyph} {riskMeta.text}
                      </span>
                      <span className="ml-2 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {reg.riskScore.toFixed(0)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {reg.events24h} / {reg.events30d}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                        {reg.trend === 'ARTIŞTA' ? (
                          <span className="inline-flex items-center gap-0.5 text-amber-500 font-sans font-medium">
                            <ArrowUpRight className="w-3.5 h-3.5" /> Artışta
                          </span>
                        ) : reg.trend === 'AZALIŞTA' ? (
                          <span className="inline-flex items-center gap-0.5 text-emerald-500 font-sans font-medium">
                            <ArrowDownRight className="w-3.5 h-3.5" /> Azalışta
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 text-slate-500 dark:text-slate-400 font-sans">
                            <Minus className="w-3.5 h-3.5" /> Stabil
                          </span>
                        )}
                        <span className="text-slate-400">·</span>
                        <span
                          className={
                            reg.staLtaRatio >= 1.8
                              ? 'text-rose-500 font-semibold'
                              : 'text-slate-600 dark:text-slate-300'
                          }
                        >
                          {reg.staLtaRatio.toFixed(1)}x
                        </span>
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      %{reg.probM45_7d.toFixed(1)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="text-amber-500 font-semibold">
                        M {reg.shortTermMaxMagEst.toFixed(1)}
                      </span>
                      <span className="text-slate-400 mx-1">/</span>
                      <span className="text-slate-600 dark:text-slate-300">
                        Mw {reg.tectonicMaxMagMax.toFixed(1)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onFocusRegion(reg);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                      >
                        <Compass className="w-3.5 h-3.5" />
                        Odakla
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Streamlined 3-Section Written Regional Evaluation Report */}
      {selectedRegion && (
        <section
          ref={reportRef}
          aria-label="Seçili Bölge Yazılı Sismik Değerlendirme Raporu"
          className="p-6 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
                <FileText className="w-3.5 h-3.5 text-cyan-500" />
                <span>Bölge Sismik Değerlendirme Raporu</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {Math.round(selectedRegion.radiusKm * 2)} km Çap
                </span>
              </div>
              <h3 className="text-base font-display font-semibold text-slate-900 dark:text-white">
                {selectedRegion.name}
              </h3>
            </div>

            <button
              type="button"
              onClick={() => onFocusRegion(selectedRegion)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Compass className="w-3.5 h-3.5 text-cyan-500" />
              Haritada Göster
            </button>
          </div>

          {/* 3 Clear Summary Headlines */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Kısa Vade İstatistiksel Tavan (30g)
              </div>
              <div className="text-xl font-mono font-semibold tabular-nums text-amber-500 mt-1">
                M {selectedRegion.shortTermMaxMagEst.toFixed(1)}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Şiddet: {selectedRegion.shortTermIntensity}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Fay Segmenti Maksimum Kapasitesi
              </div>
              <div className="text-xl font-mono font-semibold tabular-nums text-rose-500 mt-1">
                Mw {selectedRegion.tectonicMaxMagMin.toFixed(1)} – {selectedRegion.tectonicMaxMagMax.toFixed(1)}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Tam Kırılma: {selectedRegion.tectonicMaxIntensity}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Bölgesel Stres & Olasılık (b={selectedRegion.bValue.toFixed(2)})
              </div>
              <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1.5">
                7g M≥3.5: %{selectedRegion.probM35_7d.toFixed(1)} · 30g M≥5.0: %{selectedRegion.probM50_30d.toFixed(1)}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {selectedRegion.faultMechanism} · Derinlik ~{selectedRegion.avgDepthKm} km
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
            <div className="space-y-2">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                1. Aktivite ve Maksimum Büyüklük Değerlendirmesi
              </h4>
              <p>
                Bu {Math.round(selectedRegion.radiusKm * 2)} km çaplı havzada son 24 saatte <strong className="font-mono">{selectedRegion.events24h}</strong>, son 30 günde{' '}
                <strong className="font-mono">{selectedRegion.events30d}</strong> deprem kaydedildi (en büyük{' '}
                <strong className="font-mono">M {selectedRegion.maxMag30d.toFixed(1)}</strong>). Mevcut sismik hız ve{' '}
                <strong className="font-mono">b = {selectedRegion.bValue.toFixed(2)}</strong> stres değeri baz alındığında önümüzdeki 30 günde istatistiksel üst sınır{' '}
                <strong className="font-mono">M {selectedRegion.shortTermMaxMagEst.toFixed(1)}</strong> ({selectedRegion.shortTermIntensity}) olarak öngörülmektedir. Fayın tam segment kırılmasında üretebileceği en büyük deprem ise{' '}
                <strong className="font-mono">Mw {selectedRegion.tectonicMaxMagMin.toFixed(1)}–{selectedRegion.tectonicMaxMagMax.toFixed(1)}</strong> düzeyindedir.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  2. Büyük Sarsıntı Sonrası Risk: Azaldı mı, Öncü mü?
                </h4>
                <span
                  className={`text-xs font-medium ${
                    selectedRegion.sequenceEvaluation.status === 'YÜKSEK_ÖNCÜ_DİKKAT'
                      ? 'text-rose-500'
                      : selectedRegion.sequenceEvaluation.status === 'NORMAL_ARTÇI_SEYİR'
                        ? 'text-amber-500'
                        : 'text-emerald-500'
                  }`}
                >
                  {selectedRegion.sequenceEvaluation.verdictTitle}
                </span>
              </div>
              <p>{selectedRegion.sequenceEvaluation.verdictSummary}</p>
              {selectedRegion.sequenceEvaluation.hasRecentSignificantEvent && (
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 pt-1">
                  Tepe: M {selectedRegion.sequenceEvaluation.peakMagnitude.toFixed(1)} ({selectedRegion.sequenceEvaluation.aftershockCount} artçı) · Fay enerjisi boşalımı: %{selectedRegion.sequenceEvaluation.energyDischargePct.toFixed(1)} · 7g M&gt;{selectedRegion.sequenceEvaluation.peakMagnitude.toFixed(1)} olasılığı: %{selectedRegion.sequenceEvaluation.probLargerNext7dPct.toFixed(1)}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Critical Surge Follow-Up M >= 4.0 Verification Logs */}
      <section className="rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-rose-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Kritik Artış Doğrulama Kayıtları (Sonraki 7 Gün İçinde M ≥ 4.0)
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Kritik artış tespit edilen bölgelerde takip eden 7 gün içinde M ≥ 4.0 deprem gerçekleştiğinde kalıcı olarak loglanır · Şu an{' '}
              <strong className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                {data.criticalSurgeWatches.length}
              </strong>{' '}
              kritik bölge izleniyor
            </p>
          </div>

          {data.criticalSurgeHits.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const header = [
                  'Bolge',
                  'Kritik_Artis_Zamani_TRT',
                  'Artis_Orani',
                  'Z_Skoru',
                  'Deprem_Zamani_TRT',
                  'Buyukluk',
                  'Gecen_Sure_Saat',
                  'Konum',
                  'Mod',
                ].join(',');
                const rows = data.criticalSurgeHits.map((h) =>
                  [
                    `"${h.regionName}"`,
                    `"${h.surgeDetectedAtStr}"`,
                    h.surgeRateRatio.toFixed(1),
                    h.surgeZScore.toFixed(1),
                    `"${h.eventTimeStr}"`,
                    h.eventMagnitude.toFixed(1),
                    h.elapsedHours.toFixed(1),
                    `"${h.eventLocation.replace(/"/g, '""')}"`,
                    h.sourceMode,
                  ].join(','),
                );
                const blob = new Blob(['\uFEFF' + [header, ...rows].join('\n')], {
                  type: 'text/csv;charset=utf-8;',
                });
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = `kritik-artis-m4-log-${new Date().toISOString().slice(0, 10)}.csv`;
                link.click();
                URL.revokeObjectURL(url);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Log CSV
            </button>
          )}
        </div>

        {data.criticalSurgeHits.length > 0 || data.criticalSurgeWatches.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4">Kritik Artış Bölgesi</th>
                  <th className="py-2.5 px-4">Artış Tespiti</th>
                  <th className="py-2.5 px-4">Gerçekleşen Deprem (M ≥ 4.0)</th>
                  <th className="py-2.5 px-4 text-right">Geçen Süre</th>
                  <th className="py-2.5 px-4 text-right">Harita</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {[...data.criticalSurgeHits]
                  .sort((a, b) => b.eventTimeMs - a.eventTimeMs)
                  .map((hit) => (
                  <tr
                    key={hit.hitId}
                    className="hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {hit.regionName}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {hit.surgeRateRatio.toFixed(1)}x hız · +{hit.surgeZScore.toFixed(1)}σ
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {hit.surgeDetectedAtStr}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold tabular-nums text-rose-500">
                          M {hit.eventMagnitude.toFixed(1)}
                        </span>
                        <span className="text-slate-800 dark:text-slate-200 truncate max-w-xs">
                          {hit.eventLocation}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {hit.eventTimeStr} TRT
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-500 font-medium whitespace-nowrap">
                      {hit.elapsedHours >= 24
                        ? `+${(hit.elapsedHours / 24).toFixed(1)} gün`
                        : `+${hit.elapsedHours.toFixed(1)} saat`}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onFocusPoint(hit.eventLatitude, hit.eventLongitude)}
                        className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                      >
                        Odakla
                      </button>
                    </td>
                  </tr>
                ))}
                {[...data.criticalSurgeWatches]
                  .filter((watch) => !data.criticalSurgeHits.some((hit) => hit.watchId === watch.watchId))
                  .sort((a, b) => b.detectedAtMs - a.detectedAtMs)
                  .map((watch) => (
                    <tr
                      key={watch.watchId}
                      className="hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {watch.regionName}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {watch.rateRatio.toFixed(1)}x hız · +{watch.zScore.toFixed(1)}σ
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {watch.detectedAtStr}
                      </td>
                      <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400">
                        İzleniyor — henüz M ≥ 4.0 yok
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        7 gün
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onFocusPoint(watch.centerLat, watch.centerLon)}
                          className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                        >
                          Odakla
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
            Kritik artış uyarısı sonrasında henüz 7 gün içinde M ≥ 4.0 düzeyinde yeni bir takip depremi kaydedilmedi. Gerçekleştiğinde tarih, saat ve geçen süre bilgisiyle kalıcı olarak burada listelenir.
          </div>
        )}
      </section>

      {/* Dual Analytical Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800">
          <GutenbergRichterChart
            points={data.gutenbergRichter}
            bValue={data.catalogStats.globalBValue}
            aValue={data.catalogStats.globalAValue}
            mc={data.catalogStats.globalMc}
            windowDays={data.windowDays}
          />
        </div>

        <div className="p-5 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800">
          <ActivityTimelineChart
            hourlySeries={data.hourlySeries}
            dailySeries={data.dailySeries}
          />
        </div>
      </div>
    </div>
  );
}
