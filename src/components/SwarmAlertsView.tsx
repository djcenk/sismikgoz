import { AlertTriangle, FileText, MapPin } from 'lucide-react';
import type { SwarmAlert } from '../types/seismic';

interface SwarmAlertsViewProps {
  swarms: SwarmAlert[];
  diameterKm: number;
  onFocusSwarm: (swarm: SwarmAlert) => void;
  onSelectSwarmReport: (swarm: SwarmAlert) => void;
}

export default function SwarmAlertsView({
  swarms,
  diameterKm,
  onFocusSwarm,
  onSelectSwarmReport,
}: SwarmAlertsViewProps) {
  if (swarms.length === 0) {
    return (
      <div className="px-5 py-4 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
        <div className="text-xs text-slate-600 dark:text-slate-300">
          <span className="font-semibold text-emerald-500 mr-2">●</span>
          Şu anda eşik üstü olağandışı deprem fırtınası veya aktivite sıçraması tespit edilmedi.
        </div>
      </div>
    );
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-500" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Aktif Aktivite Artışı Uyarıları
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            · {diameterKm} km çap içinde 30 günlük ortalamaya göre hızlanan bölgeler
          </span>
        </div>
        <span className="text-xs font-mono tabular-nums text-amber-500 font-medium">
          {swarms.length} Aktif Küme
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {swarms.map((sw) => {
          const isCritical = sw.severity === 'KRİTİK';
          const isHigh = sw.severity === 'YÜKSEK';

          return (
            <div
              key={sw.id}
              className="p-4 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span
                    className={`font-medium ${
                      isCritical
                        ? 'text-rose-500'
                        : isHigh
                          ? 'text-amber-500'
                          : 'text-cyan-500'
                    }`}
                  >
                    {isCritical ? '✖ Kritik Artış' : isHigh ? '▲ Yüksek Artış' : '● Orta Artış'}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                    {sw.rateRatio.toFixed(1)}x hız · Maks M{sw.maxMagnitude.toFixed(1)}
                  </span>
                </div>

                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {sw.regionName}
                </h3>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Son 24 saatte <strong className="font-mono tabular-nums">{sw.eventCount24h}</strong> deprem
                  (ort. {sw.baselineDailyAvg.toFixed(1)}/gün · ort. derinlik {sw.avgDepthKm} km).
                </p>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => onSelectSwarmReport(sw)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Risk Raporunu Aç
                </button>

                <button
                  type="button"
                  onClick={() => onFocusSwarm(sw)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5 text-amber-500" />
                  Harita
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
