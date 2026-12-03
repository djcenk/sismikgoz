import { useState } from 'react';
import type { TimeSeriesBucket } from '../types/seismic';

interface ActivityTimelineChartProps {
  hourlySeries: TimeSeriesBucket[];
  dailySeries: TimeSeriesBucket[];
}

export default function ActivityTimelineChart({
  hourlySeries,
  dailySeries,
}: ActivityTimelineChartProps) {
  const [mode, setMode] = useState<'48h' | '30d'>('48h');
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const series = mode === '48h' ? hourlySeries : dailySeries;
  const maxCount = Math.max(4, ...series.map((s) => s.count));
  const baseline = series[0]?.baselineAvg || 0;

  const width = 560;
  const height = 220;
  const padLeft = 38;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 30;

  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const barStep = plotW / Math.max(1, series.length);
  const barWidth = Math.max(3, barStep * 0.68);

  const yBaseline = height - padBottom - (Math.min(maxCount, baseline) / maxCount) * plotH;
  const hovered = hoveredIndex !== null ? series[hoveredIndex] : null;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Sismik Aktivite Yoğunluğu & Anomali Eşiği
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Referans ortalamasının (kesikli çizgi) üzerindeki sıçramalar yerel kümeleşmeyi işaret eder
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setMode('48h');
              setHoveredIndex(null);
            }}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              mode === '48h'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Son 48 Saat
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('30d');
              setHoveredIndex(null);
            }}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              mode === '30d'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Son {dailySeries.length} Gün
          </button>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto overflow-visible select-none"
        role="img"
        aria-label="Sismik Aktivite Zaman Serisi Grafiği"
      >
        {[0, 0.5, 1].map((frac) => {
          const val = Math.round(maxCount * frac);
          const y = height - padBottom - frac * plotH;
          return (
            <g key={frac}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono tabular-nums"
              >
                {val}
              </text>
            </g>
          );
        })}

        {series.map((bucket, idx) => {
          const x = padLeft + idx * barStep + (barStep - barWidth) / 2;
          const barH = (bucket.count / maxCount) * plotH;
          const y = height - padBottom - barH;
          const isSpike = bucket.count > Math.max(2, baseline * 1.85);
          const isHovered = hoveredIndex === idx;

          return (
            <g key={`${bucket.timestamp}_${idx}`}>
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={Math.max(1, barH)}
                rx="1.5"
                fill={isSpike ? '#F59E0B' : '#06B6D4'}
                fillOpacity={isHovered ? 1 : isSpike ? 0.88 : 0.72}
              />
              <rect
                x={padLeft + idx * barStep}
                y={padTop}
                width={barStep}
                height={plotH}
                fill="transparent"
                className="cursor-crosshair"
                onMouseEnter={() => setHoveredIndex(idx)}
                onMouseLeave={() => setHoveredIndex(null)}
              />
            </g>
          );
        })}

        {/* Baseline average dashed line */}
        <line
          x1={padLeft}
          y1={yBaseline}
          x2={width - padRight}
          y2={yBaseline}
          stroke="#EF4444"
          strokeWidth="1.2"
          strokeDasharray="4 4"
        />

        {/* X Axis sparse labels */}
        {series
          .filter((_, idx) => idx % Math.max(1, Math.floor(series.length / 6)) === 0)
          .map((bucket) => {
            const origIdx = series.indexOf(bucket);
            const x = padLeft + origIdx * barStep + barStep / 2;
            return (
              <text
                key={`lbl_${bucket.timestamp}`}
                x={x}
                y={height - 10}
                textAnchor="middle"
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono tabular-nums"
              >
                {bucket.label}
              </text>
            );
          })}
      </svg>

      {hovered && (
        <div className="mt-2 flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-md px-3 py-1.5">
          <span>Zaman: {hovered.label}</span>
          <span className="text-slate-400">·</span>
          <span>Deprem Sayısı: {hovered.count}</span>
          <span className="text-slate-400">·</span>
          <span>Maks Büyüklük: M {hovered.maxMag.toFixed(1)}</span>
          <span className="text-slate-400">·</span>
          <span>Enerji: {hovered.energyMJ.toLocaleString('tr-TR')} MJ</span>
        </div>
      )}
    </div>
  );
}
