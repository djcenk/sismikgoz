import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildForecastSnapshot } from './server/forecastEngine.ts';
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

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
    lastBackgroundSync: lastBackgroundSyncIso,
  });
});

app.get('/api/seismic/overview', async (req, res) => {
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
    app.get('*', (_req, res) => {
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
