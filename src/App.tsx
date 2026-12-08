import {
  Activity,
  AlertTriangle,
  Bell,
  Moon,
  RefreshCw,
  Sun,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import CatalogView from './components/CatalogView';
import ForecastModelsView from './components/ForecastModelsView';
import NotificationModal from './components/NotificationModal';
import SeismicMap from './components/SeismicMap';
import type {
  AppNotification,
  EarthquakeEvent,
  ForecastResponse,
  NotificationSettings,
  NotificationSettingsSavePayload,
  RegionalForecast,
  SwarmAlert,
} from './types/seismic';
import { playAlertTone } from './utils/audioAlert';
import { apiUrl } from './apiUrl';

type ActiveTab = 'map' | 'forecast' | 'catalog';

const DEFAULT_SETTINGS: NotificationSettings = {
  browserEnabled: false,
  soundEnabled: true,
  minMagnitude: 3.5,
  swarmAlertsEnabled: true,
  riskChangeAlertsEnabled: true,
  pushoverEnabled: false,
  watchedProvinces: [],
  regionWatches: [],
};

const SETTINGS_STORAGE_KEY = 'sismikgoz_notification_settings_v1';

function calcDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('map');
  const [windowDays, setWindowDays] = useState<number>(30);
  const [diameterKm, setDiameterKm] = useState<number>(150);
  const [isDark, setIsDark] = useState<boolean>(true);

  const [data, setData] = useState<ForecastResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedEvent, setSelectedEvent] = useState<EarthquakeEvent | null>(null);
  const [selectedSwarm, setSelectedSwarm] = useState<SwarmAlert | null>(null);
  const [focusedRegion, setFocusedRegion] = useState<RegionalForecast | null>(null);
  const [focusCoords, setFocusCoords] = useState<{
    lat: number;
    lon: number;
    zoom?: number;
    seq: number;
  } | null>(null);

  const [isNotifModalOpen, setIsNotifModalOpen] = useState<boolean>(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [activeToast, setActiveToast] = useState<AppNotification | null>(null);
  const [permissionStatus, setPermissionStatus] = useState<
    NotificationPermission | 'unsupported'
  >(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return window.Notification.permission;
  });

  const [settings, setSettings] = useState<NotificationSettings>(() => {
    try {
      const saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (saved) return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_SETTINGS;
  });

  const [pushoverTesting, setPushoverTesting] = useState(false);
  const [pushoverFeedback, setPushoverFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const seenEventFingerprintsRef = useRef<Array<{ timestamp: number; lat: number; lon: number }>>([]);
  const seenSwarmKeysRef = useRef<Set<string>>(new Set());
  const seenServerNotifIdsRef = useRef<Set<string>>(new Set());
  const initialLoadDoneRef = useRef<boolean>(false);
  const requestSeqRef = useRef<number>(0);

  // Sync dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [isDark]);

  const cachePublicSettingsLocally = (next: NotificationSettings) => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  };

  const saveSettingsToServer = useCallback(async (payload: NotificationSettingsSavePayload) => {
    // Optimistically update non-secret UI fields
    const {
      pushoverUserKeyInput: _u,
      pushoverAppTokenInput: _t,
      clearPushoverCredentials: _c,
      ...publicFields
    } = payload;
    setSettings(publicFields);
    cachePublicSettingsLocally(publicFields);

    const res = await fetch(apiUrl('/api/notifications/settings'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      throw new Error('Bildirim ayarları kaydedilemedi.');
    }
    const body = (await res.json()) as { settings?: NotificationSettings };
    if (body.settings) {
      setSettings(body.settings);
      cachePublicSettingsLocally(body.settings);
    }
  }, []);

  // Hydrate persistent settings & alert inbox from server on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(apiUrl('/api/notifications/settings'));
        if (!res.ok) return;
        const body = (await res.json()) as {
          settings?: NotificationSettings;
          notifications?: AppNotification[];
        };
        if (cancelled) return;

        if (body.notifications) {
          for (const n of body.notifications) {
            seenServerNotifIdsRef.current.add(n.id);
          }
          setNotifications(body.notifications);
        }

        if (body.settings) {
          const srv = body.settings;
          const serverIsFreshDefault =
            srv.regionWatches.length === 0 &&
            srv.watchedProvinces.length === 0 &&
            !srv.hasPushoverUserKey &&
            !srv.pushoverEnabled &&
            srv.minMagnitude === DEFAULT_SETTINGS.minMagnitude;

          let localCandidate: Partial<NotificationSettings> | null = null;
          try {
            const rawLocal = localStorage.getItem(SETTINGS_STORAGE_KEY);
            if (rawLocal) localCandidate = JSON.parse(rawLocal) as Partial<NotificationSettings>;
          } catch {
            localCandidate = null;
          }

          if (
            serverIsFreshDefault &&
            localCandidate &&
            ((localCandidate.regionWatches?.length ?? 0) > 0 ||
              (localCandidate.watchedProvinces?.length ?? 0) > 0 ||
              (localCandidate.minMagnitude !== undefined &&
                localCandidate.minMagnitude !== DEFAULT_SETTINGS.minMagnitude))
          ) {
            await saveSettingsToServer({ ...DEFAULT_SETTINGS, ...localCandidate });
          } else {
            setSettings(srv);
            cachePublicSettingsLocally(srv);
          }
        }
      } catch {
        // Offline / retry later
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [saveSettingsToServer]);

  const dispatchNotification = useCallback(
    (notif: AppNotification) => {
      setNotifications((prev) => {
        if (prev.some((p) => p.id === notif.id)) return prev;
        if (
          notif.type === 'EARTHQUAKE' &&
          notif.latitude !== undefined &&
          notif.longitude !== undefined &&
          prev.some(
            (p) =>
              p.type === 'EARTHQUAKE' &&
              p.latitude !== undefined &&
              p.longitude !== undefined &&
              p.message === notif.message &&
              calcDistanceKm(p.latitude, p.longitude, notif.latitude!, notif.longitude!) <= 45,
          )
        ) {
          return prev;
        }
        return [notif, ...prev].slice(0, 40);
      });
      setActiveToast(notif);

      if (settings.soundEnabled) {
        playAlertTone(notif.severity);
      }

      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        window.Notification.permission === 'granted'
      ) {
        try {
          new window.Notification(notif.title, {
            body: notif.message,
            tag: notif.id,
          });
        } catch {
          // Fallback silently to in-app toast
        }
      }
    },
    [settings.soundEnabled],
  );

  const fetchOverview = useCallback(
    async (isManual = false) => {
      const reqSeq = ++requestSeqRef.current;
      if (isManual) setRefreshing(true);
      try {
        const res = await fetch(apiUrl(`/api/seismic/overview?days=${windowDays}&diameterKm=${diameterKm}`));
        if (!res.ok) {
          throw new Error(`Sunucu yanıt hatası (${res.status})`);
        }
        const payload = (await res.json()) as ForecastResponse;
        if (reqSeq !== requestSeqRef.current) return;
        setData(payload);
        setFocusedRegion((prev) =>
          prev
            ? payload.regionalForecasts.find((r) => r.regionId === prev.regionId) ?? prev
            : null,
        );
        setSelectedSwarm((prev) =>
          prev ? payload.swarms.find((s) => s.id === prev.id) ?? null : null,
        );
        setError(null);

        // Sync persistent server-side notifications (risk increases/decreases, 24/7 watches)
        if (payload.recentNotifications && payload.recentNotifications.length > 0) {
          const freshServerAlerts: AppNotification[] = [];
          for (const srvNotif of payload.recentNotifications) {
            if (!seenServerNotifIdsRef.current.has(srvNotif.id)) {
              seenServerNotifIdsRef.current.add(srvNotif.id);
              freshServerAlerts.push(srvNotif);
              if (srvNotif.type === 'EARTHQUAKE' && srvNotif.id.startsWith('srv_ev_')) {
                seenEventIdsRef.current.add(srvNotif.id.replace('srv_ev_', ''));
              }
            }
          }

          if (initialLoadDoneRef.current && freshServerAlerts.length > 0) {
            for (const item of freshServerAlerts.slice(0, 3)) {
              dispatchNotification(item);
            }
          } else if (freshServerAlerts.length > 0) {
            setNotifications(payload.recentNotifications);
          }
        }

        // Select newest event on initial load if none selected
        if (!initialLoadDoneRef.current) {
          for (const ev of payload.events) {
            seenEventIdsRef.current.add(ev.id);
            if (ev.kandilliId) seenEventIdsRef.current.add(ev.kandilliId);
            if (ev.afadId) {
              seenEventIdsRef.current.add(ev.afadId);
              seenEventIdsRef.current.add(`afad_${ev.afadId}`);
            }
          }
          seenEventFingerprintsRef.current = payload.events
            .slice(0, 200)
            .map((ev) => ({ timestamp: ev.timestamp, lat: ev.latitude, lon: ev.longitude }));
          for (const sw of payload.swarms) {
            seenSwarmKeysRef.current.add(`${sw.province}_${sw.severity}`);
          }
          if (payload.events.length > 0) {
            setSelectedEvent(payload.events[0]);
          }
          initialLoadDoneRef.current = true;
        } else {
          // Check for brand-new earthquakes meeting user rules (city+diameter OR general threshold)
          const nowClientMs = Date.now();
          seenEventFingerprintsRef.current = seenEventFingerprintsRef.current.filter(
            (fp) => nowClientMs - fp.timestamp <= 36 * 60 * 60 * 1000,
          );
          const newEvents = payload.events.filter((ev) => {
            if (nowClientMs - ev.timestamp > 3 * 60 * 60 * 1000) return false;
            const ids = [
              ev.id,
              ...(ev.kandilliId ? [ev.kandilliId] : []),
              ...(ev.afadId ? [ev.afadId, `afad_${ev.afadId}`] : []),
            ];
            if (ids.some((id) => seenEventIdsRef.current.has(id))) {
              for (const id of ids) seenEventIdsRef.current.add(id);
              return false;
            }
            const geoTimeMatch = seenEventFingerprintsRef.current.some(
              (fp) =>
                Math.abs(fp.timestamp - ev.timestamp) <= 75_000 &&
                calcDistanceKm(fp.lat, fp.lon, ev.latitude, ev.longitude) <= 45,
            );
            if (geoTimeMatch) {
              for (const id of ids) seenEventIdsRef.current.add(id);
              return false;
            }
            return true;
          });
          for (const ev of newEvents) {
            seenEventIdsRef.current.add(ev.id);
            if (ev.kandilliId) seenEventIdsRef.current.add(ev.kandilliId);
            if (ev.afadId) {
              seenEventIdsRef.current.add(ev.afadId);
              seenEventIdsRef.current.add(`afad_${ev.afadId}`);
            }
            seenEventFingerprintsRef.current.unshift({
              timestamp: ev.timestamp,
              lat: ev.latitude,
              lon: ev.longitude,
            });
            let matchedLabel: string | null = null;

            if (settings.regionWatches.length > 0) {
              const matchingRule = settings.regionWatches.find(
                (rule) =>
                  ev.magnitude >= rule.minMagnitude &&
                  calcDistanceKm(rule.latitude, rule.longitude, ev.latitude, ev.longitude) <=
                    rule.diameterKm / 2,
              );
              if (matchingRule) {
                matchedLabel = `${matchingRule.cityName} (${matchingRule.diameterKm} km)`;
              }
            } else {
              const matchesProvince =
                settings.watchedProvinces.length === 0 ||
                settings.watchedProvinces.some((p) =>
                  ev.province.toLocaleLowerCase('tr-TR').includes(p.toLocaleLowerCase('tr-TR')),
                );
              if (ev.magnitude >= settings.minMagnitude && matchesProvince) {
                matchedLabel = ev.province;
              }
            }

            if (matchedLabel) {
              dispatchNotification({
                id: `notif_ev_${ev.id}`,
                type: 'EARTHQUAKE',
                severity:
                  ev.magnitude >= 4.5 ? 'KRİTİK' : ev.magnitude >= 3.5 ? 'YÜKSEK' : 'ORTA',
                title: `Yeni Deprem: M ${ev.magnitude.toFixed(1)} · ${matchedLabel}`,
                message: `${ev.location} · Derinlik ${ev.depthKm.toFixed(1)} km · ${ev.localTimeStr}`,
                timestamp: Date.now(),
                read: false,
                latitude: ev.latitude,
                longitude: ev.longitude,
                magnitude: ev.magnitude,
                province: ev.province,
              });
            }
          }

          // Check for new swarm spikes
          if (settings.swarmAlertsEnabled) {
            for (const sw of payload.swarms) {
              const key = `${sw.province}_${sw.severity}`;
              if (!seenSwarmKeysRef.current.has(key)) {
                seenSwarmKeysRef.current.add(key);
                let matches = false;
                if (settings.regionWatches.length > 0) {
                  matches = settings.regionWatches.some(
                    (rule) =>
                      calcDistanceKm(rule.latitude, rule.longitude, sw.centerLat, sw.centerLon) <=
                      rule.diameterKm / 2 + sw.radiusKm * 0.4,
                  );
                } else {
                  matches =
                    settings.watchedProvinces.length === 0 ||
                    settings.watchedProvinces.some((p) =>
                      sw.province.toLocaleLowerCase('tr-TR').includes(p.toLocaleLowerCase('tr-TR')),
                    );
                }

                if (matches) {
                  dispatchNotification({
                    id: `notif_sw_${sw.id}_${Date.now()}`,
                    type: 'SWARM',
                    severity: sw.severity,
                    title: `Aktivite Artışı Uyarısı: ${sw.regionName}`,
                    message: sw.summary,
                    timestamp: Date.now(),
                    read: false,
                    latitude: sw.centerLat,
                    longitude: sw.centerLon,
                    province: sw.province,
                  });
                }
              }
            }
          }
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Kandilli ve AFAD verilerine bağlanırken hata oluştu.',
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      windowDays,
      diameterKm,
      settings.minMagnitude,
      settings.swarmAlertsEnabled,
      settings.watchedProvinces,
      settings.regionWatches,
      dispatchNotification,
    ],
  );

  // Initial load & 35s live polling
  useEffect(() => {
    setLoading((prev) => (data === null ? true : prev));
    fetchOverview(false);
    const timer = setInterval(() => {
      fetchOverview(false);
    }, 35_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowDays, diameterKm]);

  // Auto-dismiss toast after 9 seconds
  useEffect(() => {
    if (!activeToast) return;
    const t = setTimeout(() => setActiveToast(null), 9000);
    return () => clearTimeout(t);
  }, [activeToast]);

  const handleRequestPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const perm = await window.Notification.requestPermission();
    setPermissionStatus(perm);
    if (perm === 'granted') {
      void saveSettingsToServer({ ...settings, browserEnabled: true });
    }
  };

  const handleTestPushover = async (overrideUserKey?: string, overrideAppToken?: string) => {
    setPushoverTesting(true);
    setPushoverFeedback(null);
    try {
      const res = await fetch(apiUrl('/api/notifications/test'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pushoverUserKeyInput: overrideUserKey,
          pushoverAppTokenInput: overrideAppToken,
        }),
      });
      const body = (await res.json()) as {
        ok?: boolean;
        message?: string;
        settings?: NotificationSettings;
      };
      setPushoverFeedback({
        ok: Boolean(body.ok),
        message: body.message || (res.ok ? 'Pushover testi başarılı.' : 'Pushover testi başarısız.'),
      });
      if (body.settings) {
        setSettings(body.settings);
        cachePublicSettingsLocally(body.settings);
      }
    } catch {
      setPushoverFeedback({
        ok: false,
        message: 'Pushover test isteği sunucuya ulaşamadı.',
      });
    } finally {
      setPushoverTesting(false);
    }
  };

  const handleMarkAllRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    try {
      await fetch(apiUrl('/api/notifications/read'), { method: 'POST' });
    } catch {
      // Ignore network errors
    }
  };

  const handleSendTestAlert = () => {
    const sampleSwarm = data?.swarms[0];
    const sampleEvent = data?.events[0];
    dispatchNotification({
      id: `test_${Date.now()}`,
      type: 'TEST',
      severity: sampleSwarm ? sampleSwarm.severity : 'YÜKSEK',
      title: sampleSwarm
        ? `Test Uyarısı: ${sampleSwarm.regionName}`
        : `Test Bildirimi: M ${sampleEvent?.magnitude.toFixed(1) || '4.2'} · ${sampleEvent?.province || 'Marmara'}`,
      message: sampleSwarm
        ? sampleSwarm.summary
        : 'Kandilli ve AFAD eşik izleme bildirim kanalı aktif ve çalışıyor.',
      timestamp: Date.now(),
      read: false,
      latitude: sampleSwarm?.centerLat ?? sampleEvent?.latitude,
      longitude: sampleSwarm?.centerLon ?? sampleEvent?.longitude,
    });
  };

  const focusMapAt = (lat: number, lon: number, zoom = 9) => {
    setActiveTab('map');
    setFocusCoords({ lat, lon, zoom, seq: Date.now() });
  };

  const handleSelectEvent = (ev: EarthquakeEvent) => {
    setSelectedEvent(ev);
    setSelectedSwarm(null);
    setFocusedRegion(null);
    focusMapAt(ev.latitude, ev.longitude, 9);
  };

  const handleSelectSwarm = (sw: SwarmAlert) => {
    setSelectedSwarm(sw);
    setSelectedEvent(null);
    setFocusedRegion(null);
    focusMapAt(sw.centerLat, sw.centerLon, 9);
  };

  const handleFocusRegion = (reg: RegionalForecast) => {
    setFocusedRegion(reg);
    setSelectedSwarm(null);
    setSelectedEvent(null);
    focusMapAt(reg.centerLat, reg.centerLon, 9);
  };

  const unreadCount = notifications.filter((n) => !n.read).length;
  const appVersion = data?.appVersion || '1.1.1';

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#080B12] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F18] px-6 py-3.5">
        <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className="text-lg font-display font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer flex items-baseline gap-2"
          >
            <span>SismikGöz</span>
            <span className="text-xs font-mono font-normal tabular-nums text-slate-400">
              v{appVersion}
            </span>
          </button>

          {/* Zone 2: Clean Single-line Nav Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                { id: 'map', label: 'Canlı Harita' },
                { id: 'forecast', label: 'Risk & Tahmin' },
                { id: 'catalog', label: 'Katalog' },
              ] as const
            ).map((nav) => {
              const isActive = activeTab === nav.id;
              return (
                <button
                  key={nav.id}
                  type="button"
                  onClick={() => setActiveTab(nav.id)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'border-cyan-500 text-slate-900 dark:text-white'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {nav.label}
                  {nav.id === 'forecast' && data && data.swarms.length > 0 && (
                    <span className="ml-1.5 font-mono text-xs text-amber-500 tabular-nums">
                      ({data.swarms.length} uyarı)
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setIsNotifModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-cyan-600 text-white hover:bg-slate-800 dark:hover:bg-cyan-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Bildirimler</span>
              {unreadCount > 0 && (
                <span className="font-mono tabular-nums text-[11px]">({unreadCount})</span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Row */}
      <div className="md:hidden border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F18] px-4 py-2 flex items-center gap-4 overflow-x-auto">
        {(
          [
            { id: 'map', label: 'Canlı Harita' },
            { id: 'forecast', label: 'Risk & Tahmin' },
            { id: 'catalog', label: 'Katalog' },
          ] as const
        ).map((nav) => (
          <button
            key={nav.id}
            type="button"
            onClick={() => setActiveTab(nav.id)}
            className={`text-xs font-medium py-1 border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === nav.id
                ? 'border-cyan-500 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400'
            }`}
          >
            {nav.label}
          </button>
        ))}
      </div>

      {/* Main Workspace */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* Workspace Telemetry & Calibration Ribbon (below header, per Science reference) */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
            <span className="font-medium text-slate-900 dark:text-slate-100">
              Kandilli Rasathanesi & AFAD Birleşik Sismik İzleme
            </span>
            <span className="text-slate-400">·</span>
            {data ? (
              <span className="font-mono tabular-nums">
                <span className={data.sourceHealth.kandilli ? 'text-emerald-500' : 'text-amber-500'}>
                  {data.sourceHealth.kandilli ? '●' : '▲'} Kandilli
                </span>
                {' / '}
                <span className={data.sourceHealth.afad ? 'text-emerald-500' : 'text-amber-500'}>
                  {data.sourceHealth.afad ? '●' : '▲'} AFAD
                </span>
                {' · '}
                Güncelleme: {data.generatedAt} TRT
              </span>
            ) : (
              <span className="font-mono">Veri akışına bağlanılıyor...</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800"
              title="Bölgesel analiz ve uyarı çapı"
            >
              <span className="px-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Çap
              </span>
              {[100, 150, 200, 250].map((km) => (
                <button
                  key={km}
                  type="button"
                  onClick={() => setDiameterKm(km)}
                  className={`px-2 py-1 text-xs font-mono tabular-nums rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    diameterKm === km
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {km} km
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800">
              {[14, 30, 60].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setWindowDays(d)}
                  className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    windowDays === d
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {d} Gün
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => fetchOverview(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] text-slate-700 dark:text-slate-200 hover:border-cyan-500/40 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Yenile
            </button>

            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label={isDark ? 'Açık Tema' : 'Koyu Tema'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] text-slate-600 dark:text-slate-300 hover:border-cyan-500/40 transition-colors cursor-pointer"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {error && (
          <div className="p-4 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-4">
            <span>✖ {error}</span>
            <button
              type="button"
              onClick={() => fetchOverview(true)}
              className="px-3 py-1.5 rounded-md bg-rose-600 text-white font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              Tekrar Dene
            </button>
          </div>
        )}

        {/* 4-Column Full-Width KPI Summary Strip */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Son 24 Saat Aktivitesi
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {data ? data.catalogStats.eventsLast24h : '—'}
              </span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">deprem</span>
            </div>
            <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {data
                ? `${data.catalogStats.kandilliCount} KOERI · ${data.catalogStats.afadCount} AFAD`
                : 'Yükleniyor...'}
            </div>
          </div>

          <div className="p-4 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Aktivite Artışı Uyarısı
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className={`text-2xl font-mono font-semibold tabular-nums ${
                  data && data.swarms.length > 0
                    ? 'text-amber-500'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {data ? data.swarms.length : '—'}
              </span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                aktif küme
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
              {data && data.swarms[0]
                ? `▲ ${data.swarms[0].regionName} (${data.swarms[0].rateRatio.toFixed(1)}x)`
                : '● Anomali eşiği altında'}
            </div>
          </div>

          <div className="p-4 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Katalog b-Değeri (Stres)
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-mono font-semibold tabular-nums text-cyan-600 dark:text-cyan-400">
                {data ? data.catalogStats.globalBValue.toFixed(2) : '—'}
              </span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                Mc {data ? data.catalogStats.globalMc.toFixed(1) : '—'}
              </span>
            </div>
            <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {data
                ? `${data.catalogStats.totalEvents.toLocaleString('tr-TR')} olay (${data.windowDays}g)`
                : 'Hesaplanıyor...'}
            </div>
          </div>

          <div className="p-4 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Dönem En Yüksek Sarsıntı
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className={`text-2xl font-mono font-semibold tabular-nums ${
                  data && data.catalogStats.maxMagnitude >= 4.5
                    ? 'text-rose-500'
                    : data && data.catalogStats.maxMagnitude >= 3.5
                      ? 'text-amber-500'
                      : 'text-slate-900 dark:text-white'
                }`}
              >
                {data ? `M ${data.catalogStats.maxMagnitude.toFixed(1)}` : '—'}
              </span>
            </div>
            <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {data
                ? `24s Enerji: ${data.catalogStats.totalEnergyMJ24h.toLocaleString('tr-TR')} MJ`
                : 'Hesaplanıyor...'}
            </div>
          </div>
        </section>

        {/* Loading Skeleton */}
        {loading && !data ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-8 h-[560px] rounded-lg bg-slate-200/60 dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800 animate-pulse" />
            <div className="lg:col-span-4 h-[560px] rounded-lg bg-slate-200/60 dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800 animate-pulse" />
          </div>
        ) : null}

        {/* Active View Content */}
        {data && activeTab === 'map' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Dominant Map Viewport */}
            <div className="lg:col-span-8 h-[580px] lg:h-[640px]">
              <SeismicMap
                events={data.events}
                swarms={data.swarms}
                riskGrid={data.riskGrid}
                regionWatches={settings.regionWatches}
                selectedEvent={selectedEvent}
                selectedSwarm={selectedSwarm}
                focusedRegion={focusedRegion}
                onSelectEvent={handleSelectEvent}
                onSelectSwarm={handleSelectSwarm}
                isDark={isDark}
                focusCoords={focusCoords}
              />
            </div>

            {/* Right Telemetry & Event Inspector Column */}
            <div className="lg:col-span-4 flex flex-col gap-4 h-[640px]">
              {/* Top Swarm Spike Banner (if any active) */}
              {data.swarms.length > 0 && (
                <div className="p-4 rounded-lg bg-white dark:bg-[#0F141F] border border-amber-500/40 shrink-0">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-500">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Aktivite Artışı Uyarısı ({data.swarms.length})
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setActiveTab('forecast')}
                        className="text-xs font-medium text-amber-500 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Risk Raporları
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectSwarm(data.swarms[0])}
                        className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Odakla
                      </button>
                    </div>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {data.swarms[0].regionName}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 line-clamp-2">
                    {data.swarms[0].summary}
                  </p>
                </div>
              )}

              {/* Selected Event / Swarm Details */}
              {selectedSwarm ? (
                <div className="p-4 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800 shrink-0 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-amber-500">
                      Seçili Aktivite Kümesi · {selectedSwarm.severity}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedSwarm(null)}
                      className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      Kapat
                    </button>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {selectedSwarm.regionName}
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-500">24s Sayı</div>
                      <div className="font-semibold">{selectedSwarm.eventCount24h}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Hız Oranı</div>
                      <div className="font-semibold text-amber-500">
                        {selectedSwarm.rateRatio}x
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Z-Skoru</div>
                      <div className="font-semibold text-rose-500">
                        +{selectedSwarm.zScore}σ
                      </div>
                    </div>
                  </div>
                </div>
              ) : selectedEvent ? (
                <div className="p-4 rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800 shrink-0 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Seçili Deprem Çözümü
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {selectedEvent.localTimeStr} TRT
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {selectedEvent.location}
                    </h3>
                    <span
                      className={`text-lg font-mono font-bold tabular-nums shrink-0 ${
                        selectedEvent.magnitude >= 4.5
                          ? 'text-rose-500'
                          : selectedEvent.magnitude >= 3.5
                            ? 'text-amber-500'
                            : 'text-cyan-500'
                      }`}
                    >
                      M {selectedEvent.magnitude.toFixed(1)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-500">Derinlik</div>
                      <div>{selectedEvent.depthKm.toFixed(1)} km</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Koordinat</div>
                      <div>
                        {selectedEvent.latitude.toFixed(2)}, {selectedEvent.longitude.toFixed(2)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Kaynak</div>
                      <div>
                        {selectedEvent.source === 'BOTH'
                          ? 'KOERI + AFAD'
                          : selectedEvent.source === 'KANDILLI'
                            ? 'Kandilli'
                            : 'AFAD'}
                      </div>
                    </div>
                  </div>

                  {selectedEvent.source === 'BOTH' && (
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 pt-1">
                      Kandilli: M {selectedEvent.kandilliMag?.toFixed(1)} ({selectedEvent.kandilliDepth?.toFixed(1)} km) · AFAD: M {selectedEvent.afadMag?.toFixed(1)} ({selectedEvent.afadDepth?.toFixed(1)} km)
                    </div>
                  )}
                </div>
              ) : null}

              {/* Live Earthquake Feed List */}
              <div className="flex-1 min-h-0 flex flex-col rounded-lg bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <Activity className="w-3.5 h-3.5 text-cyan-500" />
                    Son Depremler Akışı
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('catalog')}
                    className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    Tüm Katalog
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800/70">
                  {data.events.slice(0, 45).map((ev) => {
                    const isSelected = selectedEvent?.id === ev.id;
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => handleSelectEvent(ev)}
                        className={`w-full text-left px-4 py-2.5 transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                          isSelected
                            ? 'bg-cyan-500/10'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                            {ev.location}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                            {ev.localTimeStr.slice(11, 19)} · {ev.depthKm.toFixed(1)} km ·{' '}
                            {ev.source === 'BOTH'
                              ? 'KOERI & AFAD'
                              : ev.source === 'KANDILLI'
                                ? 'Kandilli'
                                : 'AFAD'}
                          </div>
                        </div>

                        <div
                          className={`text-sm font-mono font-semibold tabular-nums shrink-0 ${
                            ev.magnitude >= 4.5
                              ? 'text-rose-500'
                              : ev.magnitude >= 3.5
                                ? 'text-amber-500'
                                : ev.magnitude >= 2.5
                                  ? 'text-cyan-600 dark:text-cyan-400'
                                  : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {ev.magnitude.toFixed(1)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {data && activeTab === 'forecast' && (
          <ForecastModelsView
            data={data}
            onFocusRegion={handleFocusRegion}
            onFocusSwarm={handleSelectSwarm}
            onFocusPoint={(lat, lon) => focusMapAt(lat, lon, 9)}
          />
        )}

        {data && activeTab === 'catalog' && (
          <CatalogView events={data.events} onSelectEventOnMap={handleSelectEvent} />
        )}
      </main>

      {/* Quiet Scientific Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 px-6 py-4 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <span>
            SismikGöz v{appVersion} · Veri Kaynakları: B.Ü. Kandilli Rasathanesi (KOERI) ve T.C. İçişleri Bakanlığı AFAD Deprem Dairesi
          </span>
          <span className="font-mono tabular-nums">
            Olasılıksal Analiz · Güncelleme Aralığı: 35s
          </span>
        </div>
      </footer>

      {/* Notification Settings & Inbox Modal */}
      <NotificationModal
        isOpen={isNotifModalOpen}
        onClose={() => setIsNotifModalOpen(false)}
        settings={settings}
        onSaveSettings={saveSettingsToServer}
        permissionStatus={permissionStatus}
        onRequestPermission={handleRequestPermission}
        onSendTestAlert={handleSendTestAlert}
        onTestPushover={handleTestPushover}
        pushoverTesting={pushoverTesting}
        pushoverFeedback={pushoverFeedback}
        notifications={notifications}
        onMarkAllRead={handleMarkAllRead}
        onFocusPoint={(lat, lon, zoom) => focusMapAt(lat, lon, zoom)}
      />

      {/* Live Toast Alert */}
      {activeToast && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-[900] max-w-sm w-full p-4 rounded-lg bg-white dark:bg-[#0F141F] border border-amber-500/50 shadow-xl flex items-start justify-between gap-3"
        >
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <span
                className={
                  activeToast.severity === 'KRİTİK' ? 'text-rose-500' : 'text-amber-500'
                }
              >
                {activeToast.severity === 'KRİTİK' ? '✖' : '▲'}
              </span>
              <span className="truncate">{activeToast.title}</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
              {activeToast.message}
            </p>
            {activeToast.latitude && activeToast.longitude && (
              <button
                type="button"
                onClick={() => {
                  focusMapAt(activeToast.latitude!, activeToast.longitude!, 8);
                  setActiveToast(null);
                }}
                className="mt-2 text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
              >
                Haritada Göster
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setActiveToast(null)}
            aria-label="Bildirimi Kapat"
            className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
