import {
  Bell,
  BellRing,
  Check,
  MapPin,
  Plus,
  Send,
  ShieldAlert,
  Smartphone,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { TURKISH_CITY_COORDS, WATCHABLE_PROVINCES } from '../data/turkeyFaults';
import { foldTurkish, TURKISH_PROVINCIAL_CENTERS } from '../../server/turkishCities';
import type {
  AppNotification,
  NotificationSettings,
  NotificationSettingsSavePayload,
  RegionWatchRule,
} from '../types/seismic';

interface NotificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: NotificationSettings;
  onSaveSettings: (payload: NotificationSettingsSavePayload) => Promise<void> | void;
  permissionStatus: NotificationPermission | 'unsupported';
  onRequestPermission: () => void;
  onSendTestAlert: () => void;
  onTestPushover: (overrideUserKey?: string, overrideAppToken?: string) => Promise<void>;
  pushoverTesting: boolean;
  pushoverFeedback: { ok: boolean; message: string } | null;
  notifications: AppNotification[];
  onMarkAllRead: () => void;
  onFocusPoint: (lat: number, lon: number, zoom?: number) => void;
}

const DIAMETER_OPTIONS = [50, 75, 100, 150, 200, 250, 300];
const MAGNITUDE_OPTIONS = [2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0];

export default function NotificationModal({
  isOpen,
  onClose,
  settings,
  onSaveSettings,
  permissionStatus,
  onRequestPermission,
  onSendTestAlert,
  onTestPushover,
  pushoverTesting,
  pushoverFeedback,
  notifications,
  onMarkAllRead,
  onFocusPoint,
}: NotificationModalProps) {
  const sortedCities = useMemo(() => {
    const aliasByName = new Map(
      TURKISH_PROVINCIAL_CENTERS.map((city) => [foldTurkish(city.name), city.aliases ?? []]),
    );
    return [...TURKISH_CITY_COORDS]
      .map((city) => ({
        ...city,
        aliases: aliasByName.get(foldTurkish(city.name)) ?? [],
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, []);

  const [citySearch, setCitySearch] = useState('');
  const [filterReady, setFilterReady] = useState(false);
  const [selectedCity, setSelectedCity] = useState('İstanbul');
  const [selectedDiameterKm, setSelectedDiameterKm] = useState(150);
  const [selectedRuleMag, setSelectedRuleMag] = useState(3.5);
  const [selectedRiskChange, setSelectedRiskChange] = useState(true);

  const [pushoverUserInput, setPushoverUserInput] = useState('');
  const [pushoverTokenInput, setPushoverTokenInput] = useState('');
  const [savingKeys, setSavingKeys] = useState(false);

  const filteredCities = useMemo(() => {
    const raw = citySearch.trim();
    // Browser autofill can drop an email into the box; that must not hide the 81 il.
    if (!raw || raw.includes('@')) return sortedCities;
    const q = foldTurkish(raw);
    return sortedCities.filter(
      (c) =>
        foldTurkish(c.name).includes(q) ||
        c.aliases.some((alias) => foldTurkish(alias).includes(q)),
    );
  }, [citySearch, sortedCities]);

  if (!isOpen) return null;

  const activeCityChoice = sortedCities.find((c) => c.name === selectedCity) || sortedCities[0];

  const handleAddRegionWatch = async () => {
    if (!activeCityChoice) return;
    const ruleId = `rw_${activeCityChoice.name}_${selectedDiameterKm}`.replace(
      /[^a-zA-Z0-9_-]/g,
      '_',
    );
    const nextRule: RegionWatchRule = {
      id: ruleId,
      cityName: activeCityChoice.name,
      latitude: activeCityChoice.lat,
      longitude: activeCityChoice.lon,
      diameterKm: selectedDiameterKm,
      minMagnitude: selectedRuleMag,
      notifyOnRiskChange: selectedRiskChange,
    };

    const existingIdx = settings.regionWatches.findIndex((r) => r.id === ruleId);
    const nextWatches =
      existingIdx >= 0
        ? settings.regionWatches.map((r, i) => (i === existingIdx ? { ...r, ...nextRule } : r))
        : [...settings.regionWatches, nextRule];

    await onSaveSettings({
      ...settings,
      regionWatches: nextWatches,
    });
  };

  const handleRemoveRegionWatch = async (id: string) => {
    const nextWatches = settings.regionWatches.filter((w) => w.id !== id);
    await onSaveSettings({
      ...settings,
      regionWatches: nextWatches,
    });
  };

  const handleSavePushoverKeys = async () => {
    setSavingKeys(true);
    try {
      await onSaveSettings({
        ...settings,
        pushoverEnabled: true,
        pushoverUserKeyInput: pushoverUserInput.trim() || undefined,
        pushoverAppTokenInput: pushoverTokenInput.trim() || undefined,
      });
      setPushoverUserInput('');
      setPushoverTokenInput('');
    } finally {
      setSavingKeys(false);
    }
  };

  const handleClearPushoverKeys = async () => {
    setSavingKeys(true);
    try {
      await onSaveSettings({
        ...settings,
        clearPushoverCredentials: true,
      });
      setPushoverUserInput('');
      setPushoverTokenInput('');
    } finally {
      setSavingKeys(false);
    }
  };

  const toggleProvince = (province: string) => {
    const exists = settings.watchedProvinces.includes(province);
    const next = exists
      ? settings.watchedProvinces.filter((p) => p !== province)
      : [...settings.watchedProvinces, province];
    void onSaveSettings({ ...settings, watchedProvinces: next });
  };

  const formatRiskBadgeClass = (level?: string) => {
    if (level === 'KRİTİK') return 'text-rose-500 border-rose-500/40 bg-rose-500/10';
    if (level === 'YÜKSEK') return 'text-amber-500 border-amber-500/40 bg-amber-500/10';
    if (level === 'ORTA') return 'text-cyan-500 border-cyan-500/40 bg-cyan-500/10';
    return 'text-emerald-500 border-emerald-500/40 bg-emerald-500/10';
  };

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Anlık Bildirim Ayarları ve Uyarı Geçmişi"
    >
      <div className="w-full max-w-3xl max-h-[90vh] overflow-hidden flex flex-col rounded-xl bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-800 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <BellRing className="w-5 h-5 text-cyan-500" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Bölgesel İzleme, Pushover ve Kalıcı Bildirim Ayarları
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Ayarlar sunucu diskinde kalıcı olarak saklanır ve güncellemelerde kaybolmaz.
              </p>
            </div>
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
          {/* 1. City + Diameter Regional Watch Builder */}
          <section className="pb-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-emerald-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Bölgeye Göre Bildirim Kuralları (Şehir + Çap km)
                </h3>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {settings.regionWatches.length} aktif bölge
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B0F18] border border-slate-200 dark:border-slate-800">
              <div className="sm:col-span-4 space-y-1">
                <label
                  htmlFor="sismikgoz-il-filtre"
                  className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                >
                  Şehir Ara / Seç (81 İl)
                </label>
                <form autoComplete="off" onSubmit={(e) => e.preventDefault()} className="space-y-1">
                  <input
                    id="sismikgoz-il-filtre"
                    name="sismikgoz-il-filtre"
                    type="search"
                    inputMode="search"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    readOnly={!filterReady}
                    onFocus={() => setFilterReady(true)}
                    role="combobox"
                    aria-autocomplete="list"
                    aria-controls="sismikgoz-il-listbox"
                    aria-expanded="true"
                    value={citySearch}
                    onChange={(e) => setCitySearch(e.target.value.replace(/@.*/g, ''))}
                    placeholder="İl adı yazın (ör. İstanbul, İzmit, Urfa)"
                    className="w-full px-2.5 py-1.5 text-xs rounded-md bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                  <div
                    id="sismikgoz-il-listbox"
                    role="listbox"
                    aria-label="81 il"
                    className="max-h-32 overflow-y-auto rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F141F]"
                  >
                    {filteredCities.length === 0 ? (
                      <div className="px-2.5 py-1.5 text-xs text-slate-500">Eşleşen il yok</div>
                    ) : (
                      filteredCities.map((c) => {
                        const active = c.name === activeCityChoice?.name;
                        return (
                          <button
                            key={c.name}
                            type="button"
                            role="option"
                            aria-selected={active}
                            onClick={() => setSelectedCity(c.name)}
                            className={`block w-full text-left px-2.5 py-1 text-xs cursor-pointer ${
                              active
                                ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 font-medium'
                                : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            {c.name}
                          </button>
                        );
                      })
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Seçili il: {activeCityChoice?.name ?? '—'}
                  </p>
                </form>
              </div>

              <div className="sm:col-span-3 space-y-1">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  İzleme Çapı (km)
                </label>
                <select
                  value={selectedDiameterKm}
                  onChange={(e) => setSelectedDiameterKm(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                >
                  {DIAMETER_OPTIONS.map((km) => (
                    <option key={km} value={km}>
                      {km} km çap (r={km / 2} km)
                    </option>
                  ))}
                </select>

                <label className="flex items-center gap-2 pt-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedRiskChange}
                    onChange={(e) => setSelectedRiskChange(e.target.checked)}
                    className="w-3.5 h-3.5 accent-cyan-500 cursor-pointer"
                  />
                  Risk artış/azalış uyarısı
                </label>
              </div>

              <div className="sm:col-span-3 space-y-1">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Deprem Eşiği
                </label>
                <select
                  value={selectedRuleMag}
                  onChange={(e) => setSelectedRuleMag(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md bg-white dark:bg-[#0F141F] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                >
                  {MAGNITUDE_OPTIONS.map((m) => (
                    <option key={m} value={m}>
                      M ≥ {m.toFixed(1)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2 flex items-end">
                <button
                  type="button"
                  onClick={handleAddRegionWatch}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Ekle
                </button>
              </div>
            </div>

            {settings.regionWatches.length === 0 ? (
              <div className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                Henüz şehir ve çap bazlı bölge kuralı eklenmedi. Kural eklediğinizde sadece seçili daireler içindeki depremler ve bölgesel risk artış/azalışları takip edilir.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {settings.regionWatches.map((rule) => (
                  <div
                    key={rule.id}
                    className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {rule.cityName}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {rule.diameterKm} km çap · M ≥ {rule.minMagnitude.toFixed(1)}
                      </span>
                      {rule.lastRiskLevel && rule.lastRiskScore !== undefined && (
                        <span
                          className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded border ${formatRiskBadgeClass(
                            rule.lastRiskLevel,
                          )}`}
                        >
                          {rule.lastRiskLevel} {rule.lastRiskScore.toFixed(0)}/100
                        </span>
                      )}
                      {rule.notifyOnRiskChange && (
                        <span className="text-[11px] text-cyan-600 dark:text-cyan-400">
                          Risk Değişimi Aktif
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onFocusPoint(rule.latitude, rule.longitude, 8);
                          onClose();
                        }}
                        className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Haritada Gör
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveRegionWatch(rule.id)}
                        aria-label={`${rule.cityName} kuralını sil`}
                        className="p-1.5 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 2. Pushover 24/7 Mobile Notifications */}
          <section className="pb-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-cyan-500" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Pushover 7/24 Anlık Mobil Bildirim
                  </h3>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {settings.hasPushoverUserKey && settings.hasPushoverAppToken
                      ? settings.usingEnvPushover
                        ? `● Sunucu ortam değişkeninden aktif (${settings.pushoverUserKeyMasked})`
                        : `● Sunucuda kalıcı kayıtlı (${settings.pushoverUserKeyMasked})`
                      : '▲ Pushover User Key ve API Token henüz tanımlanmadı'}
                  </div>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                <span>Pushover Aktif</span>
                <input
                  type="checkbox"
                  checked={settings.pushoverEnabled}
                  onChange={(e) =>
                    void onSaveSettings({ ...settings, pushoverEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-cyan-500 cursor-pointer"
                />
              </label>
            </div>

            <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F18] border border-slate-200 dark:border-slate-800 cursor-pointer">
              <span className="text-xs text-slate-700 dark:text-slate-200 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
                <span>
                  Bölgesel Risk <strong>Arttığında veya Azaldığında</strong> Pushover Bildirimi Gönder
                </span>
              </span>
              <input
                type="checkbox"
                checked={settings.riskChangeAlertsEnabled}
                onChange={(e) =>
                  void onSaveSettings({ ...settings, riskChangeAlertsEnabled: e.target.checked })
                }
                className="w-4 h-4 accent-cyan-500 cursor-pointer shrink-0"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Pushover User Key
                </label>
                <input
                  type="password"
                  value={pushoverUserInput}
                  onChange={(e) => setPushoverUserInput(e.target.value)}
                  placeholder={
                    settings.pushoverUserKeyMasked
                      ? `${settings.pushoverUserKeyMasked} (değiştirmek için girin)`
                      : 'uQiRzpo4DXghDmr9QzzfQu27cmVRsG'
                  }
                  className="w-full px-3 py-2 text-xs font-mono rounded-md bg-white dark:bg-[#0B0F18] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Pushover API Token / Key
                </label>
                <input
                  type="password"
                  value={pushoverTokenInput}
                  onChange={(e) => setPushoverTokenInput(e.target.value)}
                  placeholder={
                    settings.pushoverAppTokenMasked
                      ? `${settings.pushoverAppTokenMasked} (değiştirmek için girin)`
                      : 'azGDORePK8gMaC0QOYAMyEEuzJnyUi'
                  }
                  className="w-full px-3 py-2 text-xs font-mono rounded-md bg-white dark:bg-[#0B0F18] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={savingKeys || (!pushoverUserInput.trim() && !pushoverTokenInput.trim())}
                  onClick={handleSavePushoverKeys}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  {savingKeys ? 'Kaydediliyor...' : 'Anahtarları Kalıcı Kaydet'}
                </button>
                <button
                  type="button"
                  disabled={pushoverTesting}
                  onClick={() =>
                    void onTestPushover(
                      pushoverUserInput.trim() || undefined,
                      pushoverTokenInput.trim() || undefined,
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5 text-cyan-500" />
                  {pushoverTesting ? 'Gönderiliyor...' : 'Pushover Test Et'}
                </button>
              </div>

              {(settings.hasPushoverUserKey || settings.hasPushoverAppToken) &&
                !settings.usingEnvPushover && (
                  <button
                    type="button"
                    disabled={savingKeys}
                    onClick={handleClearPushoverKeys}
                    className="text-xs text-rose-500 hover:underline cursor-pointer"
                  >
                    Kayıtlı Anahtarları Temizle
                  </button>
                )}
            </div>

            {(pushoverFeedback || settings.lastPushoverStatus) && (
              <div
                className={`px-3 py-2 rounded-md text-xs border ${
                  (pushoverFeedback ?? settings.lastPushoverStatus)?.ok
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                }`}
              >
                {(pushoverFeedback ?? settings.lastPushoverStatus)?.message}
                {!pushoverFeedback && settings.lastPushoverStatus?.at
                  ? ` (${settings.lastPushoverStatus.at} TRT)`
                  : ''}
              </div>
            )}
          </section>

          {/* 3. Browser Permission, Sound & Swarm Toggles */}
          <section className="pb-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Tarayıcı Masaüstü Bildirimleri
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {permissionStatus === 'granted'
                    ? '● İzin verildi — eşik üzerindeki depremler ve risk değişimleri anında iletilir.'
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
                  Uygulama İçi Test
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
                  Genel Deprem Eşiği (Bölge Kuralı Yoksa):{' '}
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
                    void onSaveSettings({ ...settings, minMagnitude: Number(e.target.value) })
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
                      void onSaveSettings({ ...settings, swarmAlertsEnabled: e.target.checked })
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
                      void onSaveSettings({ ...settings, soundEnabled: e.target.checked })
                    }
                    className="w-4 h-4 accent-cyan-500 cursor-pointer"
                  />
                </label>
              </div>
            </div>
          </section>

          {/* 4. Fallback Province Chips (only when user wants province-name filter instead of circles) */}
          {settings.regionWatches.length === 0 && (
            <section className="pb-5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between mb-2">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  Genel İl Filtresi (
                  {settings.watchedProvinces.length === 0
                    ? 'Tüm Türkiye'
                    : `${settings.watchedProvinces.length} il seçili`}
                  )
                </div>
                {settings.watchedProvinces.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void onSaveSettings({ ...settings, watchedProvinces: [] })}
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
            </section>
          )}

          {/* 5. Recent Notification Log */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Son Uyarı Akışı (Kalıcı Geçmiş)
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
                Henüz yeni bir eşik aşımı veya risk değişimi bildirimi kaydedilmedi.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {notifications.slice(0, 15).map((item) => (
                  <div key={item.id} className="px-4 py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-900 dark:text-slate-100">
                        <span
                          className={
                            item.type === 'RISK_DECREASE'
                              ? 'text-emerald-500'
                              : item.severity === 'KRİTİK'
                                ? 'text-rose-500'
                                : item.severity === 'YÜKSEK'
                                  ? 'text-amber-500'
                                  : 'text-cyan-500'
                          }
                        >
                          {item.type === 'RISK_DECREASE'
                            ? '▼'
                            : item.severity === 'KRİTİK'
                              ? '✖'
                              : item.severity === 'YÜKSEK'
                                ? '▲'
                                : '●'}
                        </span>
                        <span className="truncate">{item.title}</span>
                        {item.pushoverSent && (
                          <span className="text-[10px] font-mono text-emerald-500">
                            Pushover ✓
                          </span>
                        )}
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
          </section>
        </div>
      </div>
    </div>
  );
}
