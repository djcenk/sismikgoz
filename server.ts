import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildForecastSnapshot, mergeFullCatalog } from './server/forecastEngine.ts';
import {
  evaluateAndDispatchNotifications,
  getPublicNotificationSettings,
  getServerAlertHistory,
  markAllServerAlertsRead,
  saveNotificationSettings,
  sendPushoverMessage,
} from './server/notificationService.ts';
import {
  getHistoricalAfadCatalog,
  getLiveSources,
  mergeKandilliAndAfad,
} from './server/seismicService.ts';
import type { NotificationSettingsSavePayload } from './src/types/seismic.ts';
import { APP_BASE_PATH } from './basePath.ts';
import { CLUSTER_FOCUS_DIAMETER_KM } from './server/clusterFocus.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let APP_VERSION = '1.1.0';
try {
  const pkgRaw = fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8');
  const pkg = JSON.parse(pkgRaw) as { version?: string };
  if (pkg.version) APP_VERSION = pkg.version;
} catch {
  // Fallback to default version
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
let isBackgroundMonitorRunning = false;
let lastBackgroundSyncIso: string | null = null;

async function runOverviewCycle(windowDays = 30, diameterKm = CLUSTER_FOCUS_DIAMETER_KM, evaluateAlerts = false) {
  const [live, historicalCatalog] = await Promise.all([
    getLiveSources(),
    getHistoricalAfadCatalog(windowDays),
  ]);

  const { merged, matchedCount } = mergeKandilliAndAfad(live.kandilli, live.afadRecent);
  const fullCatalog = mergeFullCatalog(merged, historicalCatalog, Date.now());

  const snapshot = buildForecastSnapshot({
    mergedRecent: merged,
    historicalCatalog,
    kandilliCount: live.kandilli.length,
    afadCount: live.afadRecent.length,
    matchedCount,
    lastUpdatedKandilli: live.lastUpdatedKandilli,
    lastUpdatedAfad: live.lastUpdatedAfad,
    sourceHealth: live.health,
    windowDays,
    diameterKm,
  });

  const recentNotifications =
    evaluateAlerts || windowDays === 30
      ? await evaluateAndDispatchNotifications({
          events: fullCatalog,
          swarms: snapshot.swarms,
          regionalForecasts: snapshot.regionalForecasts,
          criticalSurgeHits: snapshot.criticalSurgeHits,
          windowDays,
          nowMs: Date.now(),
        })
      : getServerAlertHistory();

  return {
    ...snapshot,
    recentNotifications,
  };
}

async function runBackgroundMonitorCycle() {
  if (isBackgroundMonitorRunning) return;
  isBackgroundMonitorRunning = true;
  try {
    await runOverviewCycle(30, CLUSTER_FOCUS_DIAMETER_KM, true);
    lastBackgroundSyncIso = new Date().toISOString();
  } catch (err) {
    console.warn('Arka plan sismik izleme döngüsü hatası:', err);
  } finally {
    isBackgroundMonitorRunning = false;
  }
}

app.use(express.json({ limit: '256kb' }));

// Traefik keeps the /sismikgoz prefix. Rewrite it so /api and /assets match
// the routes below whether or not the proxy strips the prefix.
app.use((req, _res, next) => {
  const url = req.url || '/';
  if (url === APP_BASE_PATH || url.startsWith(`${APP_BASE_PATH}/`) || url.startsWith(`${APP_BASE_PATH}?`)) {
    const stripped = url.slice(APP_BASE_PATH.length);
    req.url = stripped.length > 0 ? stripped : '/';
  }
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
    lastBackgroundSync: lastBackgroundSyncIso,
  });
});

app.get('/api/notifications/settings', (_req, res) => {
  res.json({
    settings: getPublicNotificationSettings(),
    notifications: getServerAlertHistory(),
  });
});

app.post('/api/notifications/settings', (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({ error: 'Geçersiz bildirim ayar verisi.' });
    return;
  }
  const saved = saveNotificationSettings(req.body as Partial<NotificationSettingsSavePayload>);
  res.json({ ok: true, settings: saved });
});

app.post('/api/notifications/test', async (req, res) => {
  const body =
    req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as { pushoverUserKeyInput?: string; pushoverAppTokenInput?: string })
      : {};

  const result = await sendPushoverMessage({
    title: `SismikGöz v${APP_VERSION} Test Bildirimi`,
    message:
      'Bölgesel risk artışı/azalışı ve deprem eşik bildirim kanalı başarıyla doğrulandı.',
    priority: 0,
    sound: 'pushover',
    overrideUserKey:
      typeof body.pushoverUserKeyInput === 'string' ? body.pushoverUserKeyInput : undefined,
    overrideAppToken:
      typeof body.pushoverAppTokenInput === 'string' ? body.pushoverAppTokenInput : undefined,
  });

  res.status(result.ok ? 200 : 400).json({
    ok: result.ok,
    message: result.message,
    settings: getPublicNotificationSettings(),
  });
});

app.post('/api/notifications/read', (_req, res) => {
  const notifications = markAllServerAlertsRead();
  res.json({ ok: true, notifications });
});

app.get('/api/seismic/overview', async (req, res) => {
  try {
    const rawDays = Number(req.query.days);
    const windowDays = Number.isFinite(rawDays)
      ? Math.min(90, Math.max(7, Math.round(rawDays)))
      : 30;

    const rawDiameter = Number(req.query.diameterKm);
    const diameterKm = Number.isFinite(rawDiameter)
      ? Math.min(CLUSTER_FOCUS_DIAMETER_KM, Math.max(40, Math.round(rawDiameter)))
      : CLUSTER_FOCUS_DIAMETER_KM;

    const snapshot = await runOverviewCycle(windowDays, diameterKm, false);

    res.json({
      appVersion: APP_VERSION,
      ...snapshot,
    });
  } catch (err) {
    console.error('Failed to build seismic overview:', err);
    res.status(500).json({
      error: 'Sismik veri akışı şu anda alınamıyor. Lütfen kısa süre sonra tekrar deneyin.',
    });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const httpServer = http.createServer(app);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`SismikGoz server listening on http://0.0.0.0:${PORT}`);
    setTimeout(() => {
      void runBackgroundMonitorCycle();
    }, 8_000);
    setInterval(() => {
      void runBackgroundMonitorCycle();
    }, 60_000);
  });
}

startServer();
