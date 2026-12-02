import app from './app.js';
import { env } from './config/env.js';
import { logMajorError } from './utils/errorLogger.js';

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
  process.exit(1);
});

app.listen(env.port, () => {
  console.log(`Auth & Profile API running at http://localhost:${env.port}`);
});
