import L from 'leaflet';
import { Layers, LocateFixed } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { TURKEY_FAULT_SEGMENTS } from '../data/turkeyFaults';
import type {
  EarthquakeEvent,
  RegionalForecast,
  RegionWatchRule,
  RiskGridCell,
  SwarmAlert,
} from '../types/seismic';

interface SeismicMapProps {
  events: EarthquakeEvent[];
  swarms: SwarmAlert[];
  riskGrid: RiskGridCell[];
  regionWatches?: RegionWatchRule[];
  selectedEvent: EarthquakeEvent | null;
  selectedSwarm: SwarmAlert | null;
  focusedRegion: RegionalForecast | null;
  onSelectEvent: (event: EarthquakeEvent) => void;
  onSelectSwarm: (swarm: SwarmAlert) => void;
  isDark: boolean;
  focusCoords: { lat: number; lon: number; zoom?: number; seq: number } | null;
}

class RiskHeatmapCanvasLayer extends L.Layer {
  private canvas: HTMLCanvasElement | null = null;
  private grid: RiskGridCell[] = [];

  constructor(grid: RiskGridCell[]) {
    super();
    this.grid = grid;
  }

  setGrid(grid: RiskGridCell[]) {
    this.grid = grid;
    this.redraw();
  }

  onAdd(map: L.Map): this {
    if (!this.canvas) {
      this.canvas = L.DomUtil.create('canvas', 'leaflet-risk-heatmap-layer') as HTMLCanvasElement;
      this.canvas.style.position = 'absolute';
      this.canvas.style.top = '0';
      this.canvas.style.left = '0';
      this.canvas.style.pointerEvents = 'none';
      this.canvas.style.zIndex = '250';
    }
    const pane = map.getPanes().overlayPane;
    pane.appendChild(this.canvas);
    map.on('moveend zoomend resize', this.redraw, this);
    this.redraw();
    return this;
  }

  onRemove(map: L.Map): this {
    map.off('moveend zoomend resize', this.redraw, this);
    if (this.canvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
    return this;
  }

  redraw = () => {
    const map = this._map;
    if (!map || !this.canvas) return;

    const size = map.getSize();
    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(this.canvas, topLeft);

    this.canvas.width = size.x;
    this.canvas.height = size.y;

    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, size.x, size.y);

    const zoom = map.getZoom();
    const baseRadius = Math.max(18, Math.min(72, Math.pow(2, zoom - 5.2) * 26));

    for (const cell of this.grid) {
      const pt = map.latLngToContainerPoint([cell.lat, cell.lon]);
      if (
        pt.x < -baseRadius ||
        pt.y < -baseRadius ||
        pt.x > size.x + baseRadius ||
        pt.y > size.y + baseRadius
      ) {
        continue;
      }

      const norm = Math.max(0, Math.min(1, (cell.riskScore - 15) / 80));
      if (norm <= 0.03) continue;

      let r = 6;
      let g = 182;
      let b = 212;

      if (norm < 0.45) {
        // Cyan to Amber
        const t = norm / 0.45;
        r = Math.round(6 + t * (245 - 6));
        g = Math.round(182 + t * (158 - 182));
        b = Math.round(212 + t * (11 - 212));
      } else {
        // Amber to Crimson
        const t = (norm - 0.45) / 0.55;
        r = Math.round(245 + t * (239 - 245));
        g = Math.round(158 + t * (68 - 158));
        b = Math.round(11 + t * (68 - 11));
      }

      const alpha = 0.08 + norm * 0.32;
      const grad = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, baseRadius);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha})`);
      grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, ${alpha * 0.48})`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, baseRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getMagColor(mag: number): string {
  if (mag >= 4.5) return '#EF4444';
  if (mag >= 3.5) return '#F59E0B';
  if (mag >= 2.5) return '#06B6D4';
  return '#64748B';
}

function getSwarmColor(severity: SwarmAlert['severity']): string {
  if (severity === 'KRİTİK') return '#EF4444';
  if (severity === 'YÜKSEK') return '#F59E0B';
  return '#06B6D4';
}

export default function SeismicMap({
  events,
  swarms,
  riskGrid,
  regionWatches = [],
  selectedEvent,
  selectedSwarm,
  focusedRegion,
  onSelectEvent,
  onSelectSwarm,
  isDark,
  focusCoords,
}: SeismicMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const labelLayerRef = useRef<L.TileLayer | null>(null);
  const riskLayerRef = useRef<RiskHeatmapCanvasLayer | null>(null);
  const faultLayerRef = useRef<L.LayerGroup | null>(null);
  const swarmLayerRef = useRef<L.LayerGroup | null>(null);
  const watchLayerRef = useRef<L.LayerGroup | null>(null);
  const eventLayerRef = useRef<L.LayerGroup | null>(null);
  const focusLayerRef = useRef<L.LayerGroup | null>(null);

  const [showEvents, setShowEvents] = useState(true);
  const [showRiskHeatmap, setShowRiskHeatmap] = useState(true);
  const [showFaults, setShowFaults] = useState(true);
  const [showSwarms, setShowSwarms] = useState(true);
  const [cursorCoords, setCursorCoords] = useState<{ lat: number; lon: number }>({
    lat: 39.05,
    lon: 35.25,
  });
  const [hoveredCell, setHoveredCell] = useState<RiskGridCell | null>(null);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [39.05, 35.25],
      zoom: 6,
      minZoom: 5,
      maxZoom: 12,
      zoomControl: false,
      preferCanvas: true,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const baseUrl = isDark
      ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
      : 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}';

    const refUrl = isDark
      ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}'
      : 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}';

    const tileLayer = L.tileLayer(baseUrl, {
      attribution: '&copy; Esri, HERE, Garmin, OpenStreetMap',
      maxZoom: 16,
    }).addTo(map);

    const labelLayer = L.tileLayer(refUrl, {
      maxZoom: 16,
      pane: 'overlayPane',
    }).addTo(map);

    const riskLayer = new RiskHeatmapCanvasLayer(riskGrid).addTo(map);
    const faultLayer = L.layerGroup().addTo(map);
    const swarmLayer = L.layerGroup().addTo(map);
    const watchLayer = L.layerGroup().addTo(map);
    const eventLayer = L.layerGroup().addTo(map);
    const focusLayer = L.layerGroup().addTo(map);

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      setCursorCoords({
        lat: Number(e.latlng.lat.toFixed(4)),
        lon: Number(e.latlng.lng.toFixed(4)),
      });
    });

    mapRef.current = map;
    tileLayerRef.current = tileLayer;
    labelLayerRef.current = labelLayer;
    riskLayerRef.current = riskLayer;
    faultLayerRef.current = faultLayer;
    swarmLayerRef.current = swarmLayer;
    watchLayerRef.current = watchLayer;
    eventLayerRef.current = eventLayer;
    focusLayerRef.current = focusLayer;

    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update hovered risk cell when cursor moves
  useEffect(() => {
    if (!showRiskHeatmap || riskGrid.length === 0) {
      setHoveredCell(null);
      return;
    }
    let best: RiskGridCell | null = null;
    let minD = Infinity;
    for (const cell of riskGrid) {
      const d = Math.hypot(cell.lat - cursorCoords.lat, cell.lon - cursorCoords.lon);
      if (d < 0.45 && d < minD) {
        minD = d;
        best = cell;
      }
    }
    setHoveredCell(best);
  }, [cursorCoords, riskGrid, showRiskHeatmap]);

  // Switch basemap tiles when dark/light theme changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !tileLayerRef.current) return;
    const nextBase = isDark
      ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
      : 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}';
    const nextRef = isDark
      ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}'
      : 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}';
    tileLayerRef.current.setUrl(nextBase);
    labelLayerRef.current?.setUrl(nextRef);
  }, [isDark]);

  // Sync Risk Heatmap Layer
  useEffect(() => {
    const map = mapRef.current;
    const riskLayer = riskLayerRef.current;
    if (!map || !riskLayer) return;

    riskLayer.setGrid(riskGrid);
    if (showRiskHeatmap) {
      if (!map.hasLayer(riskLayer)) riskLayer.addTo(map);
    } else {
      if (map.hasLayer(riskLayer)) map.removeLayer(riskLayer);
    }
  }, [riskGrid, showRiskHeatmap]);

  // Sync Active Fault Lines
  useEffect(() => {
    const map = mapRef.current;
    const faultLayer = faultLayerRef.current;
    if (!map || !faultLayer) return;

    faultLayer.clearLayers();
    if (!showFaults) return;

    for (const seg of TURKEY_FAULT_SEGMENTS) {
      const polyline = L.polyline(seg.coordinates, {
        color: isDark ? '#F59E0B' : '#B45309',
        weight: seg.slipRateMmYr >= 20 ? 2.4 : 1.7,
        opacity: 0.68,
        dashArray: seg.system === 'HKY' ? '6 5' : undefined,
      });

      polyline.bindTooltip(
        `<div style="font-family: 'Plus Jakarta Sans', sans-serif; font-size: 12px;">
          <div style="font-weight: 600;">${escapeHtml(seg.name)}</div>
          <div style="font-family: 'IBM Plex Mono', monospace; font-size: 11px; opacity: 0.8;">Sistem: ${escapeHtml(seg.system)} · Kayma Hızı: ~${seg.slipRateMmYr} mm/yıl</div>
        </div>`,
        { sticky: true },
      );

      polyline.addTo(faultLayer);
    }
  }, [showFaults, isDark]);

  // Sync Swarm Alert Zones
  useEffect(() => {
    const map = mapRef.current;
    const swarmLayer = swarmLayerRef.current;
    if (!map || !swarmLayer) return;

    swarmLayer.clearLayers();
    if (!showSwarms) return;

    for (const sw of swarms) {
      const color = getSwarmColor(sw.severity);
      const isSelected = selectedSwarm?.id === sw.id;

      const zoneCircle = L.circle([sw.centerLat, sw.centerLon], {
        radius: sw.radiusKm * 1000,
        color,
        weight: isSelected ? 2.5 : 1.6,
        dashArray: '6 4',
        fillColor: color,
        fillOpacity: isSelected ? 0.16 : 0.08,
      });

      zoneCircle.on('click', () => {
        onSelectSwarm(sw);
      });

      zoneCircle.bindTooltip(
        `<div style="font-family: 'Plus Jakarta Sans', sans-serif; font-size: 12px;">
          <div style="font-weight: 600;">▲ ${escapeHtml(sw.regionName)} (${escapeHtml(sw.severity)})</div>
          <div style="font-family: 'IBM Plex Mono', monospace; font-size: 11px;">24s: ${sw.eventCount24h} deprem · Oran: ${sw.rateRatio}x · Maks M ${sw.maxMagnitude.toFixed(1)}</div>
        </div>`,
      );

      zoneCircle.addTo(swarmLayer);
    }
  }, [swarms, showSwarms, selectedSwarm, onSelectSwarm]);

  // Sync Earthquake Epicenter Markers
  useEffect(() => {
    const map = mapRef.current;
    const eventLayer = eventLayerRef.current;
    if (!map || !eventLayer) return;

    eventLayer.clearLayers();
    if (!showEvents) return;

    // Render smaller events first, larger on top
    const ordered = [...events].slice(0, 450).sort((a, b) => a.magnitude - b.magnitude);

    for (const ev of ordered) {
      const color = getMagColor(ev.magnitude);
      const isSelected = selectedEvent?.id === ev.id;
      const radius = Math.max(3.5, Math.min(18, Math.pow(ev.magnitude, 1.48) * 1.45));

      const marker = L.circleMarker([ev.latitude, ev.longitude], {
        radius: isSelected ? radius + 3 : radius,
        color: isSelected ? '#FFFFFF' : color,
        weight: isSelected ? 2.2 : 1.1,
        fillColor: color,
        fillOpacity: ev.magnitude >= 3.5 ? 0.82 : 0.62,
      });

      marker.on('click', () => {
        onSelectEvent(ev);
      });

      const sourceLabel =
        ev.source === 'BOTH'
          ? `Kandilli (M ${ev.kandilliMag?.toFixed(1)}) · AFAD (M ${ev.afadMag?.toFixed(1)})`
          : ev.source === 'KANDILLI'
            ? 'Kandilli Rasathanesi'
            : 'AFAD';

      marker.bindTooltip(
        `<div style="font-family: 'Plus Jakarta Sans', sans-serif; font-size: 12px;">
          <div style="font-weight: 600;">M ${ev.magnitude.toFixed(1)} · ${escapeHtml(ev.location)}</div>
          <div style="font-family: 'IBM Plex Mono', monospace; font-size: 11px; opacity: 0.85;">${escapeHtml(ev.localTimeStr)} TRT · Derinlik: ${ev.depthKm.toFixed(1)} km</div>
          <div style="font-size: 11px; opacity: 0.75;">${escapeHtml(sourceLabel)}</div>
        </div>`,
      );

      marker.addTo(eventLayer);
    }
  }, [events, showEvents, selectedEvent, onSelectEvent]);

  // Render 100 km diameter (50 km radius) focused region ring
  useEffect(() => {
    const focusLayer = focusLayerRef.current;
    if (!focusLayer) return;
    focusLayer.clearLayers();
    if (!focusedRegion) return;

    const ring = L.circle([focusedRegion.centerLat, focusedRegion.centerLon], {
      radius: focusedRegion.radiusKm * 1000,
      color: '#06B6D4',
      weight: 2,
      dashArray: '5 4',
      fillColor: '#06B6D4',
      fillOpacity: 0.09,
    });

    ring.bindTooltip(
      `<div style="font-family: 'Plus Jakarta Sans', sans-serif; font-size: 12px;">
        <div style="font-weight: 600;">${escapeHtml(focusedRegion.name)} (${Math.round(focusedRegion.radiusKm * 2)} km Çap)</div>
        <div style="font-family: 'IBM Plex Mono', monospace; font-size: 11px;">Risk: ${focusedRegion.riskScore.toFixed(0)}/100 · b=${focusedRegion.bValue.toFixed(2)} · 24s: ${focusedRegion.events24h}</div>
      </div>`,
    );

    ring.addTo(focusLayer);
  }, [focusedRegion]);

  // Render watched city + diameter circles configured in notifications
  useEffect(() => {
    const watchLayer = watchLayerRef.current;
    if (!watchLayer) return;
    watchLayer.clearLayers();

    for (const rule of regionWatches) {
      const circle = L.circle([rule.latitude, rule.longitude], {
        radius: (rule.diameterKm / 2) * 1000,
        color: '#10B981',
        weight: 1.6,
        dashArray: '4 4',
        fillColor: '#10B981',
        fillOpacity: 0.05,
      });

      const riskInfo =
        rule.lastRiskLevel && rule.lastRiskScore !== undefined
          ? ` · Risk: ${escapeHtml(rule.lastRiskLevel)} (${rule.lastRiskScore.toFixed(0)}/100)`
          : '';

      circle.bindTooltip(
        `<div style="font-family: 'Plus Jakarta Sans', sans-serif; font-size: 12px;">
          <div style="font-weight: 600;">İzlenen Bölge: ${escapeHtml(rule.cityName)} (${rule.diameterKm} km çap)</div>
          <div style="font-family: 'IBM Plex Mono', monospace; font-size: 11px;">Eşik: M ≥ ${rule.minMagnitude.toFixed(1)}${riskInfo}</div>
        </div>`,
      );

      circle.addTo(watchLayer);
    }
  }, [regionWatches]);

  // Smooth fly-to when user focuses a region, swarm, or event
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusCoords) return;
    map.flyTo([focusCoords.lat, focusCoords.lon], focusCoords.zoom ?? 9, {
      duration: 0.7,
    });
  }, [focusCoords]);

  const handleResetView = () => {
    mapRef.current?.flyTo([39.05, 35.25], 6, { duration: 0.6 });
  };

  return (
    <div className="relative w-full h-full min-h-[480px] overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#080B12]">
      <div ref={containerRef} className="w-full h-full cursor-crosshair" />

      {/* Top-Left Layer Controls HUD */}
      <div className="absolute top-3 left-3 z-[400] flex flex-wrap items-center gap-1.5 bg-white/90 dark:bg-[#0F141F]/90 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-lg p-1.5 shadow-sm">
        <span className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
          <Layers className="w-3.5 h-3.5 text-cyan-500" />
          Katmanlar
        </span>
        <button
          type="button"
          onClick={() => setShowEvents((v) => !v)}
          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showEvents
              ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
          }`}
        >
          Depremler
        </button>
        <button
          type="button"
          onClick={() => setShowRiskHeatmap((v) => !v)}
          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showRiskHeatmap
              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
          }`}
        >
          Risk Isı Haritası
        </button>
        <button
          type="button"
          onClick={() => setShowFaults((v) => !v)}
          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showFaults
              ? 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border border-orange-500/30'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
          }`}
        >
          Fay Hatları
        </button>
        <button
          type="button"
          onClick={() => setShowSwarms((v) => !v)}
          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showSwarms
              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
          }`}
        >
          Aktivite Kümeleri
        </button>
      </div>

      {/* Top-Right Reset View & Live Cell Probe */}
      <div className="absolute top-3 right-3 z-[400] flex items-center gap-2">
        {hoveredCell && (
          <div className="hidden sm:flex items-center gap-3 px-3 py-1.5 rounded-lg bg-white/90 dark:bg-[#0F141F]/90 backdrop-blur-md border border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums">
            <span className="text-slate-500 dark:text-slate-400">Hücre Riski:</span>
            <span
              className={`font-semibold ${
                hoveredCell.riskScore >= 70
                  ? 'text-rose-500'
                  : hoveredCell.riskScore >= 45
                    ? 'text-amber-500'
                    : 'text-cyan-500'
              }`}
            >
              {hoveredCell.riskScore.toFixed(1)}/100
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-600 dark:text-slate-300">
              7g P(M≥4): %{hoveredCell.probM4_7d}
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={handleResetView}
          title="Türkiye Görünümüne Dön"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/90 dark:bg-[#0F141F]/90 backdrop-blur-md border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <LocateFixed className="w-3.5 h-3.5 text-cyan-500" />
          Sıfırla
        </button>
      </div>

      {/* Bottom-Left Crosshair Coordinate & Risk Ramp Legend */}
      <div className="absolute bottom-3 left-3 z-[400] flex flex-col gap-1.5 pointer-events-none">
        {showRiskHeatmap && (
          <div className="bg-white/90 dark:bg-[#0F141F]/90 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-[11px] font-mono tabular-nums">
            <div className="flex items-center justify-between gap-4 text-slate-600 dark:text-slate-300 mb-1">
              <span>Tahminsel Risk İndeksi</span>
              <span className="text-slate-400">0 — 100</span>
            </div>
            <div className="w-44 h-2 rounded-sm bg-gradient-to-r from-cyan-500 via-amber-500 to-rose-500" />
            <div className="flex justify-between text-[10px] text-slate-500 dark:text-slate-400 mt-1">
              <span>Düşük</span>
              <span>Orta</span>
              <span>Yüksek</span>
              <span>Kritik</span>
            </div>
          </div>
        )}
        <div className="bg-white/90 dark:bg-[#0F141F]/90 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 w-fit">
          {cursorCoords.lat.toFixed(4)}° K · {cursorCoords.lon.toFixed(4)}° D
        </div>
      </div>
    </div>
  );
}
