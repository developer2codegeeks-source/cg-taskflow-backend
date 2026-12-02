import app from './app.js';
import { env } from './config/env.js';
import { pool } from './config/db.js';
import { logMajorError } from './utils/errorLogger.js';

const server = app.listen(env.port, () => {
  console.log(`CG TaskFlow API running at http://localhost:${env.port}`);
});

let shuttingDown = false;

async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Server] Received ${signal}. Starting graceful shutdown...`);

  const forceExitTimer = setTimeout(() => {
    console.error('[Server] Forced exit after 10s shutdown timeout.');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  server.close(async () => {
    try {
      await pool.end();
      console.log('[Server] HTTP server and MySQL pool closed cleanly.');
      process.exit(0);
    } catch (err) {
      logMajorError({
        level: 'CRITICAL',
        source: 'graceful-shutdown',
        err,
        message: 'Error closing MySQL pool during shutdown',
      });
      process.exit(1);
    }
  });
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  logMajorError({
    level: 'CRITICAL',
    source: 'process-unhandledRejection',
    err: reason instanceof Error ? reason : new Error(String(reason)),
    statusCode: 500,
  });
});

process.on('uncaughtException', (err) => {
  logMajorError({
    level: 'CRITICAL',
    source: 'process-uncaughtException',
    err,
    statusCode: 500,
  });
  gracefulShutdown('uncaughtException');
});
