import { Download, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { EarthquakeEvent } from '../types/seismic';

interface CatalogViewProps {
  events: EarthquakeEvent[];
  onSelectEventOnMap: (event: EarthquakeEvent) => void;
}

export default function CatalogView({ events, onSelectEventOnMap }: CatalogViewProps) {
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'KANDILLI' | 'AFAD' | 'BOTH'>('ALL');
  const [minMag, setMinMag] = useState(0);

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('tr-TR');
    return events.filter((ev) => {
      if (ev.magnitude < minMag) return false;
      if (sourceFilter === 'KANDILLI' && ev.source !== 'KANDILLI' && ev.source !== 'BOTH') {
        return false;
      }
      if (sourceFilter === 'AFAD' && ev.source !== 'AFAD' && ev.source !== 'BOTH') {
        return false;
      }
      if (sourceFilter === 'BOTH' && ev.source !== 'BOTH') {
        return false;
      }
      if (q) {
        const haystack = `${ev.location} ${ev.province} ${ev.district || ''}`.toLocaleLowerCase('tr-TR');
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [events, search, sourceFilter, minMag]);

  const handleExportCsv = () => {
    const header = [
      'Tarih_Saat_TRT',
      'Kaynak',
      'Buyukluk',
      'Tip',
      'Kandilli_M',
      'AFAD_M',
      'Derinlik_km',
      'Enlem',
      'Boylam',
      'Il',
      'Konum',
    ].join(',');

    const rows = filtered.slice(0, 1000).map((e) =>
      [
        `"${e.localTimeStr}"`,
        e.source,
        e.magnitude.toFixed(1),
        e.magnitudeType,
        e.kandilliMag !== undefined ? e.kandilliMag.toFixed(1) : '',
        e.afadMag !== undefined ? e.afadMag.toFixed(1) : '',
        e.depthKm.toFixed(1),
        e.latitude.toFixed(4),
        e.longitude.toFixed(4),
        `"${e.province}"`,
        `"${e.location.replace(/"/g, '""')}"`,
      ].join(','),
    );

    const blob = new Blob(['\uFEFF' + [header, ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sismikgoz-katalog-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="İl, ilçe veya fay bölgesi ara..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'ALL', label: 'Tümü' },
                { id: 'KANDILLI', label: 'Kandilli' },
                { id: 'AFAD', label: 'AFAD' },
                { id: 'BOTH', label: 'Eşleşenler' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSourceFilter(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  sourceFilter === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <span>Min M:</span>
            <select
              value={minMag}
              onChange={(e) => setMinMag(Number(e.target.value))}
              className="px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 cursor-pointer"
            >
              <option value={0}>Tümü</option>
              <option value={2.0}>M ≥ 2.0</option>
              <option value={3.0}>M ≥ 3.0</option>
              <option value={4.0}>M ≥ 4.0</option>
              <option value={4.5}>M ≥ 4.5</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {filtered.length} kayıt
          </span>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            CSV İndir
          </button>
        </div>
      </div>

      {/* Data Table */}
      <div className="overflow-x-auto rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <th className="py-3 px-4">Tarih / Saat (TRT)</th>
              <th className="py-3 px-4">Büyüklük</th>
              <th className="py-3 px-4">Kandilli / AFAD</th>
              <th className="py-3 px-4 text-right">Derinlik</th>
              <th className="py-3 px-4 text-right">Koordinat</th>
              <th className="py-3 px-4">Konum & İl</th>
              <th className="py-3 px-4 text-right">Harita</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70 text-xs">
            {filtered.slice(0, 150).map((ev) => (
              <tr
                key={ev.id}
                className="hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors"
              >
                <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                  {ev.localTimeStr}
                </td>
                <td className="py-2.5 px-4 font-mono tabular-nums font-semibold whitespace-nowrap">
                  <span
                    className={
                      ev.magnitude >= 4.5
                        ? 'text-rose-500'
                        : ev.magnitude >= 3.5
                          ? 'text-amber-500'
                          : 'text-cyan-600 dark:text-cyan-400'
                    }
                  >
                    {ev.magnitudeType} {ev.magnitude.toFixed(1)}
                  </span>
                </td>
                <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  {ev.source === 'BOTH' ? (
                    <span className="font-mono tabular-nums">
                      KOERI {ev.kandilliMag?.toFixed(1)} · AFAD {ev.afadMag?.toFixed(1)}
                    </span>
                  ) : ev.source === 'KANDILLI' ? (
                    <span>Kandilli Rasathanesi</span>
                  ) : (
                    <span>AFAD</span>
                  )}
                </td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  {ev.depthKm.toFixed(1)} km
                </td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {ev.latitude.toFixed(3)}, {ev.longitude.toFixed(3)}
                </td>
                <td className="py-2.5 px-4 text-slate-800 dark:text-slate-200 max-w-xs truncate">
                  <span className="font-medium">{ev.location}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-slate-500 dark:text-slate-400">{ev.province}</span>
                </td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onSelectEventOnMap(ev)}
                    className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    Konuma Git
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {filtered.length === 0 && (
          <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            Seçili filtrelere uyan deprem kaydı bulunamadı.
          </div>
        )}
      </div>
    </div>
  );
}
