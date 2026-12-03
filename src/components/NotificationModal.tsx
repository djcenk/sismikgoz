import { Bell, BellRing, Check, Volume2, X } from 'lucide-react';
import { WATCHABLE_PROVINCES } from '../data/turkeyFaults';
import type { AppNotification, NotificationSettings } from '../types/seismic';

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
