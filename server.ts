import cookieParser from 'cookie-parser';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { env } from './backend/config/env.ts';
import { ensureStorageDirectories } from './backend/config/storage.ts';
import { testDatabaseConnection } from './backend/database/mysql.ts';
import { apiRateLimiter, errorHandler, helmetMiddleware, originCsrfGuard } from './backend/middleware/security.ts';
import apiRouter from './backend/routes/apiRouter.ts';
import { startDailyBackupScheduler } from './backend/services/backupService.ts';

async function bootstrap() {
  ensureStorageDirectories();

  const app = express();
  app.set('trust proxy', 1);

  app.use(helmetMiddleware);
  app.use(cookieParser());
  app.use(express.json({ limit: '4mb' }));
  app.use(express.urlencoded({ extended: true, limit: '4mb' }));

  // Serve Chart.js locally so charts never depend on external CDNs
  app.get('/vendor/chart.umd.js', (_req, res) => {
    const chartPath = path.resolve(process.cwd(), 'node_modules/chart.js/dist/chart.umd.js');
    if (fs.existsSync(chartPath)) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.sendFile(chartPath);
      return;
    }
    res.status(404).send('// Chart.js bundle not found');
  });

  // REST API with rate limiter and CSRF origin guard
  app.use('/api', apiRateLimiter, originCsrfGuard, apiRouter);

  // Serve pure HTML5/CSS3/Vanilla JS frontend (never expose /storage publicly!)
  const publicDir = path.resolve(process.cwd(), 'public');
  app.use(express.static(publicDir, { index: 'index.html' }));

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      return next();
    }
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.use(errorHandler);

  // Check DB connection & run migrations on boot without crashing if Aiven env vars are not yet set
  const dbStatus = await testDatabaseConnection();
  if (dbStatus.connected && dbStatus.migrationsReady) {
    console.log(`[PRINTPIX] Connected to Aiven MySQL (${dbStatus.database}) and verified migrations.`);
  } else {
    console.warn(`[PRINTPIX] Database status: ${dbStatus.error || 'Waiting for Aiven MySQL configuration.'}`);
  }

  startDailyBackupScheduler();

  app.listen(env.port, '0.0.0.0', () => {
    console.log(`[PRINTPIX STUDIOS] Server running on http://0.0.0.0:${env.port}`);
  });
}

bootstrap().catch((err) => {
  console.error('[PRINTPIX STUDIOS] Fatal startup error:', err);
  process.exit(1);
});
