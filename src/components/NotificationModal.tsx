import { Bell, BellRing, Check, Volume2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { WATCHABLE_PROVINCES } from '../data/turkeyFaults';
import type { AppNotification, NotificationSettings, RiskLevel } from '../types/seismic';
import { apiUrl } from '../apiUrl';

interface WatchedRegionRow {
  id: string;
  city: string;
  radiusKm: number;
  lastNotifiedLevel: RiskLevel | null;
}

interface RegionAlertSettings {
  pushoverAppToken: string;
  pushoverUserKey: string;
  regions: WatchedRegionRow[];
}

interface NotificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: NotificationSettings;
  onUpdateSettings: (next: NotificationSettings) => void;
  permissionStatus: NotificationPermission | 'unsupported';
  onRequestPermission: () => void;
  onSendTestAlert: () => void;
  notifications: AppNotification[];
  onMarkAllRead: () => void;
}

export default function NotificationModal({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  permissionStatus,
  onRequestPermission,
  onSendTestAlert,
  notifications,
  onMarkAllRead,
}: NotificationModalProps) {
  const [regionCity, setRegionCity] = useState('');
  const [regionRadius, setRegionRadius] = useState('50');
  const [regions, setRegions] = useState<WatchedRegionRow[]>([]);
  const [pushoverToken, setPushoverToken] = useState('');
  const [pushoverUser, setPushoverUser] = useState('');
  const [regionError, setRegionError] = useState<string | null>(null);
  const [regionSaving, setRegionSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void fetch(apiUrl('/api/region-alerts'))
      .then((res) => res.json())
      .then((data: RegionAlertSettings) => {
        if (cancelled) return;
        setRegions(Array.isArray(data.regions) ? data.regions : []);
        setPushoverToken(data.pushoverAppToken ?? '');
        setPushoverUser(data.pushoverUserKey ?? '');
      })
      .catch(() => {
        if (!cancelled) setRegionError('Bölge ayarları alınamadı.');
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const applySettings = (data: RegionAlertSettings) => {
    setRegions(Array.isArray(data.regions) ? data.regions : []);
    setPushoverToken(data.pushoverAppToken ?? '');
    setPushoverUser(data.pushoverUserKey ?? '');
    setRegionError(null);
  };

  const addRegion = async () => {
    setRegionSaving(true);
    setRegionError(null);
    try {
      const res = await fetch(apiUrl('/api/region-alerts'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ city: regionCity, radiusKm: Number(regionRadius) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRegionError(typeof data.error === 'string' ? data.error : 'Bölge eklenemedi.');
        return;
      }
      applySettings(data);
      setRegionCity('');
    } catch {
      setRegionError('Bölge eklenemedi.');
    } finally {
      setRegionSaving(false);
    }
  };

  const removeRegion = async (id: string) => {
    setRegionError(null);
    try {
      const res = await fetch(apiUrl(`/api/region-alerts/${encodeURIComponent(id)}`), { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        setRegionError(typeof data.error === 'string' ? data.error : 'Bölge silinemedi.');
        return;
      }
      applySettings(data);
    } catch {
      setRegionError('Bölge silinemedi.');
    }
  };

  const savePushover = async () => {
    setRegionSaving(true);
    setRegionError(null);
    try {
      const res = await fetch(apiUrl('/api/region-alerts/pushover'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appToken: pushoverToken, userKey: pushoverUser }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRegionError('Pushover anahtarları kaydedilemedi.');
        return;
      }
      applySettings(data);
    } catch {
      setRegionError('Pushover anahtarları kaydedilemedi.');
    } finally {
      setRegionSaving(false);
    }
  };

  if (!isOpen) return null;

  const toggleProvince = (province: string) => {
    const exists = settings.watchedProvinces.includes(province);
    const next = exists
      ? settings.watchedProvinces.filter((p) => p !== province)
      : [...settings.watchedProvinces, province];
    onUpdateSettings({ ...settings, watchedProvinces: next });
  };

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Anlık Bildirim Ayarları ve Uyarı Geçmişi"
    >
      <div className="w-full max-w-2xl max-h-[88vh] overflow-hidden flex flex-col rounded-xl bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <BellRing className="w-5 h-5 text-cyan-500" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Anlık Deprem ve Aktivite Bildirimleri
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto p-6 space-y-6">
          {/* Browser Notification Permission */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Tarayıcı Anlık Masaüstü Bildirimleri
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {permissionStatus === 'granted'
                  ? '● İzin verildi — eşik üzerindeki depremler ve aktivite artışları anında iletilir.'
                  : permissionStatus === 'denied'
                    ? '✖ Tarayıcı izni reddedildi — tarayıcı site ayarlarından izin verebilirsiniz.'
                    : permissionStatus === 'unsupported'
                      ? 'Tarayıcı bildirim API desteği bulunamadı; uygulama içi uyarılar aktif.'
                      : 'Anlık sistem bildirimleri almak için tarayıcı izni verin.'}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {permissionStatus !== 'granted' && permissionStatus !== 'unsupported' && (
                <button
                  type="button"
                  onClick={onRequestPermission}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Bildirim İzni Ver
                </button>
              )}
              <button
                type="button"
                onClick={onSendTestAlert}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Test Bildirimi Gönder
              </button>
            </div>
          </div>

          {/* Thresholds & Toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
                Minimum Deprem Büyüklüğü Eşiği:{' '}
                <span className="font-mono font-semibold text-cyan-600 dark:text-cyan-400 tabular-nums">
                  M ≥ {settings.minMagnitude.toFixed(1)}
                </span>
              </label>
              <input
                type="range"
                min={2.0}
                max={5.5}
                step={0.5}
                value={settings.minMagnitude}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, minMagnitude: Number(e.target.value) })
                }
                className="w-full accent-cyan-500 cursor-pointer"
              />
              <div className="flex justify-between text-[11px] font-mono text-slate-400 mt-1">
                <span>M 2.0</span>
                <span>M 3.5</span>
                <span>M 5.5</span>
              </div>
            </div>

            <div className="space-y-3">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-sm text-slate-700 dark:text-slate-200 flex items-center gap-2">
                  <Bell className="w-4 h-4 text-amber-500" />
                  Aktivite Artışı / Fırtına Uyarıları
                </span>
                <input
                  type="checkbox"
                  checked={settings.swarmAlertsEnabled}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, swarmAlertsEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-cyan-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-sm text-slate-700 dark:text-slate-200 flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-cyan-500" />
                  Sesli Uyarı Tonu
                </span>
                <input
                  type="checkbox"
                  checked={settings.soundEnabled}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, soundEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-cyan-500 cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Watched Provinces */}
          <div className="pb-5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                İzlenen İller ({settings.watchedProvinces.length === 0 ? 'Tüm Türkiye' : `${settings.watchedProvinces.length} il seçili`})
              </div>
              {settings.watchedProvinces.length > 0 && (
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, watchedProvinces: [] })}
                  className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                >
                  Tüm Türkiye Yap
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {WATCHABLE_PROVINCES.map((prov) => {
                const active = settings.watchedProvinces.includes(prov);
                return (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => toggleProvince(prov)}
                    className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-700 dark:text-cyan-300 font-medium'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {prov}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pb-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Bölgeye göre Pushover bildirimi
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                İl merkezi ve yarıçap içindeki risk seviyesi yükselir veya düşerse (DÜŞÜK dahil) bir kez bildirilir.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Pushover API Token
                </span>
                <input
                  type="password"
                  autoComplete="off"
                  value={pushoverToken}
                  onChange={(e) => setPushoverToken(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Pushover Kullanıcı Anahtarı
                </span>
                <input
                  type="password"
                  autoComplete="off"
                  value={pushoverUser}
                  onChange={(e) => setPushoverUser(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => void savePushover()}
              disabled={regionSaving}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
            >
              Pushover anahtarlarını kaydet
            </button>

            <div className="flex flex-wrap items-end gap-2">
              <label className="block flex-1 min-w-[10rem]">
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  İl
                </span>
                <input
                  type="text"
                  value={regionCity}
                  onChange={(e) => setRegionCity(e.target.value)}
                  placeholder="İstanbul"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="block w-28">
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Yarıçap (km)
                </span>
                <input
                  type="number"
                  min={5}
                  max={500}
                  value={regionRadius}
                  onChange={(e) => setRegionRadius(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </label>
              <button
                type="button"
                onClick={() => void addRegion()}
                disabled={regionSaving || regionCity.trim().length === 0}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors cursor-pointer disabled:opacity-60"
              >
                Ekle
              </button>
            </div>

            {regionError && (
              <p className="text-xs text-rose-500">{regionError}</p>
            )}

            {regions.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                Henüz izlenen bölge yok.
              </div>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {regions.map((region) => (
                  <li key={region.id} className="px-3 py-2 flex items-center justify-between gap-3">
                    <span className="text-sm text-slate-800 dark:text-slate-100">
                      {region.city} · {region.radiusKm} km
                      <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                        {region.lastNotifiedLevel ? `Son seviye: ${region.lastNotifiedLevel}` : 'İlk ölçüm bekleniyor'}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void removeRegion(region.id)}
                      className="text-xs text-rose-500 hover:underline cursor-pointer shrink-0"
                    >
                      Kaldır
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Recent Notification Log */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Son Uyarı Akışı
              </h3>
              {notifications.some((n) => !n.read) && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="inline-flex items-center gap-1 text-xs text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  Tümünü Okundu İşaretle
                </button>
              )}
            </div>

            {notifications.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                Henüz yeni bir eşik aşımı bildirimi kaydedilmedi.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {notifications.slice(0, 12).map((item) => (
                  <div key={item.id} className="px-4 py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-medium text-slate-900 dark:text-slate-100">
                        <span
                          className={
                            item.severity === 'KRİTİK'
                              ? 'text-rose-500'
                              : item.severity === 'YÜKSEK'
                                ? 'text-amber-500'
                                : 'text-cyan-500'
                          }
                        >
                          {item.severity === 'KRİTİK' ? '✖' : item.severity === 'YÜKSEK' ? '▲' : '●'}
                        </span>
                        <span className="truncate">{item.title}</span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {item.message}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                      {new Date(item.timestamp).toLocaleTimeString('tr-TR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
