import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { APP_BASE_PATH } from './basePath.ts';
import { buildForecastSnapshot } from './server/forecastEngine.ts';
import {
  addWatchedRegion,
  getRegionAlertSettings,
  removeWatchedRegion,
  savePushoverKeys,
} from './server/regionAlerts.ts';
import {
  getHistoricalAfadCatalog,
  getLiveSources,
  mergeKandilliAndAfad,
} from './server/seismicService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let APP_VERSION = '1.0.0';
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

async function runOverviewCycle(windowDays = 30, diameterKm = 150) {
  const [live, historicalCatalog] = await Promise.all([
    getLiveSources(),
    getHistoricalAfadCatalog(windowDays),
  ]);

  const { merged, matchedCount } = mergeKandilliAndAfad(live.kandilli, live.afadRecent);

  return buildForecastSnapshot({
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
}

async function runBackgroundMonitorCycle() {
  if (isBackgroundMonitorRunning) return;
  isBackgroundMonitorRunning = true;
  try {
    await runOverviewCycle(30, 150);
    lastBackgroundSyncIso = new Date().toISOString();
  } catch (err) {
    console.warn('Arka plan sismik izleme döngüsü hatası:', err);
  } finally {
    isBackgroundMonitorRunning = false;
  }
}

app.use(express.json());

const api = express.Router();

api.get('/api/region-alerts', (_req, res) => {
  res.json(getRegionAlertSettings());
});

api.put('/api/region-alerts/pushover', (req, res) => {
  const appToken = typeof req.body?.appToken === 'string' ? req.body.appToken : '';
  const userKey = typeof req.body?.userKey === 'string' ? req.body.userKey : '';
  savePushoverKeys(appToken, userKey);
  res.json(getRegionAlertSettings());
});

api.post('/api/region-alerts', (req, res) => {
  try {
    const city = typeof req.body?.city === 'string' ? req.body.city : '';
    const radiusKm = Number(req.body?.radiusKm);
    addWatchedRegion(city, radiusKm);
    res.status(201).json(getRegionAlertSettings());
  } catch (err) {
    const status = (err as { status?: number }).status ?? 400;
    const message = err instanceof Error ? err.message : 'Bölge kaydedilemedi.';
    res.status(status).json({ error: message });
  }
});

api.delete('/api/region-alerts/:id', (req, res) => {
  const removed = removeWatchedRegion(req.params.id);
  if (!removed) {
    res.status(404).json({ error: 'Bölge bulunamadı.' });
    return;
  }
  res.json(getRegionAlertSettings());
});

api.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
    lastBackgroundSync: lastBackgroundSyncIso,
  });
});

api.get('/api/seismic/overview', async (req, res) => {
  try {
    const rawDays = Number(req.query.days);
    const windowDays = Number.isFinite(rawDays)
      ? Math.min(90, Math.max(7, Math.round(rawDays)))
      : 30;

    const rawDiameter = Number(req.query.diameterKm);
    const diameterKm = Number.isFinite(rawDiameter)
      ? Math.min(300, Math.max(50, Math.round(rawDiameter)))
      : 150;

    const snapshot = await runOverviewCycle(windowDays, diameterKm);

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

app.use(api);
app.use(APP_BASE_PATH, api);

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
    const sendIndex = (_req: express.Request, res: express.Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    };
    app.use(APP_BASE_PATH, express.static(distDir));
    app.use(express.static(distDir));
    app.get(APP_BASE_PATH, sendIndex);
    app.get(`${APP_BASE_PATH}/*`, sendIndex);
    app.get('*', sendIndex);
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
