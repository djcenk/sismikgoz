import { useState } from 'react';
import type { GutenbergRichterPoint } from '../types/seismic';

interface GutenbergRichterChartProps {
  points: GutenbergRichterPoint[];
  bValue: number;
  aValue: number;
  mc: number;
  windowDays: number;
}

export default function GutenbergRichterChart({
  points,
  bValue,
  aValue,
  mc,
  windowDays,
}: GutenbergRichterChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="h-64 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
        Gutenberg-Richter eğrisi için yeterli katalog verisi bekleniyor.
      </div>
    );
  }

  const width = 560;
  const height = 240;
  const padLeft = 48;
  const padRight = 20;
  const padTop = 18;
  const padBottom = 34;

  const minMag = points[0].mag;
  const maxMag = Math.max(points[points.length - 1].mag, 4.5);

  const logValues = points
    .flatMap((p) => [
      p.cumulativeCount > 0 ? Math.log10(p.cumulativeCount) : 0,
      p.predictedCumulative > 0 ? Math.log10(p.predictedCumulative) : 0,
    ])
    .filter((v) => Number.isFinite(v));

  const maxLogY = Math.max(3.2, Math.ceil(Math.max(...logValues, 2) * 10) / 10);
  const minLogY = 0;

  const xScale = (mag: number) =>
    padLeft + ((mag - minMag) / Math.max(0.5, maxMag - minMag)) * (width - padLeft - padRight);
  const yScale = (logVal: number) =>
    height -
    padBottom -
    ((Math.max(minLogY, Math.min(maxLogY, logVal)) - minLogY) / (maxLogY - minLogY)) *
      (height - padTop - padBottom);

  const lineStartMag = mc;
  const lineEndMag = maxMag;
  const yStart = aValue - bValue * lineStartMag;
  const yEnd = aValue - bValue * lineEndMag;

  const hoveredPoint = hoveredIdx !== null ? points[hoveredIdx] : null;

  const yTicks = [0, 1, 2, 3, 4].filter((t) => t <= maxLogY + 0.1);

  return (
    <div className="relative">
      <div className="flex flex-wrap items-baseline justify-between gap-4 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Gutenberg-Richter Frekans-Büyüklük Dağılımı
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Son {windowDays} günlük katalog · log₁₀ N(≥M) = {aValue.toFixed(2)} − {bValue.toFixed(2)}M · Tamamlılık Eşiği M<sub>c</sub> = {mc.toFixed(1)}
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-cyan-500 inline-block" />
            Gözlenen Kümülatif N
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-amber-500 inline-block" />
            Model Eğimi (b={bValue.toFixed(2)})
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto overflow-visible select-none"
        role="img"
        aria-label="Gutenberg-Richter Frekans-Büyüklük Grafiği"
      >
        {/* Horizontal log grid lines */}
        {yTicks.map((tick) => {
          const y = yScale(tick);
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono tabular-nums"
              >
                10^{tick}
              </text>
            </g>
          );
        })}

        {/* Mc completeness threshold vertical marker */}
        <line
          x1={xScale(mc)}
          y1={padTop}
          x2={xScale(mc)}
          y2={height - padBottom}
          stroke="#64748B"
          strokeWidth="1"
          strokeDasharray="3 3"
        />
        <text
          x={xScale(mc) + 4}
          y={padTop + 10}
          className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
        >
          Mc {mc.toFixed(1)}
        </text>

        {/* Fitted Gutenberg-Richter regression line */}
        <line
          x1={xScale(lineStartMag)}
          y1={yScale(yStart)}
          x2={xScale(lineEndMag)}
          y2={yScale(yEnd)}
          stroke="#F59E0B"
          strokeWidth="2"
          strokeDasharray="5 3"
        />

        {/* Empirical points */}
        {points.map((pt, idx) => {
          if (pt.cumulativeCount <= 0) return null;
          const cx = xScale(pt.mag);
          const cy = yScale(Math.log10(pt.cumulativeCount));
          const isHovered = hoveredIdx === idx;
          return (
            <g key={pt.mag}>
              <circle
                cx={cx}
                cy={cy}
                r={isHovered ? 5.5 : 3.5}
                className={
                  pt.mag >= mc
                    ? 'fill-cyan-500 stroke-white dark:stroke-[#0F141F]'
                    : 'fill-slate-400 dark:fill-slate-600'
                }
                strokeWidth={isHovered ? 1.5 : 1}
              />
              <rect
                x={cx - 10}
                y={padTop}
                width={20}
                height={height - padTop - padBottom}
                fill="transparent"
                className="cursor-crosshair"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
              />
            </g>
          );
        })}

        {/* X Axis labels */}
        {points
          .filter((_, idx) => idx % 3 === 0)
          .map((pt) => (
            <text
              key={`x_${pt.mag}`}
              x={xScale(pt.mag)}
              y={height - 10}
              textAnchor="middle"
              className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono tabular-nums"
            >
              M{pt.mag.toFixed(1)}
            </text>
          ))}

        {/* Crosshair guide when hovered */}
        {hoveredPoint && hoveredPoint.cumulativeCount > 0 && (
          <line
            x1={xScale(hoveredPoint.mag)}
            y1={padTop}
            x2={xScale(hoveredPoint.mag)}
            y2={height - padBottom}
            className="stroke-cyan-500/50"
            strokeWidth="1"
          />
        )}
      </svg>

      {hoveredPoint && (
        <div className="mt-2 flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-md px-3 py-1.5">
          <span>Büyüklük: M ≥ {hoveredPoint.mag.toFixed(1)}</span>
          <span className="text-slate-400">·</span>
          <span>Gözlenen N: {hoveredPoint.cumulativeCount}</span>
          <span className="text-slate-400">·</span>
          <span>Model Tahmini N: {hoveredPoint.predictedCumulative.toFixed(1)}</span>
          <span className="text-slate-400">·</span>
          <span>Aralık Sayısı: {hoveredPoint.incrementalCount}</span>
        </div>
      )}
    </div>
  );
}
