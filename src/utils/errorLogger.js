import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Locally / VPS / Render -> backend/logs; on Vercel serverless (read-only fs) -> /tmp/logs
const LOGS_DIR =
  process.env.VERCEL === '1'
    ? path.join('/tmp', 'logs')
    : path.resolve(__dirname, '../../logs');

/**
 * Returns UTC date key like "2026-12-03" for daily log rotation.
 */
export function getDateKey(date = new Date()) {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getDailyLogFilePath(date = new Date()) {
  return path.join(LOGS_DIR, `errors-${getDateKey(date)}.log`);
}

function ensureLogsDir() {
  if (!fs.existsSync(LOGS_DIR)) {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  }
}

/**
 * Logs major server/database/concurrency errors into a daily rotating log file.
 * Safe in both traditional servers and read-only serverless environments.
 */
export function logMajorError({
  level = 'ERROR',
  source = 'express-backend',
  err = null,
  req = null,
  statusCode = 500,
  message = null,
  meta = null,
}) {
  const now = new Date();
  const entry = {
    timestamp: now.toISOString(),
    date: getDateKey(now),
    level,
    source,
    requestId: req?.requestId || null,
    statusCode,
    method: req?.method || null,
    url: req?.originalUrl || req?.url || null,
    userId: req?.user?.id || null,
    ip: req?.ip || req?.socket?.remoteAddress || null,
    errorName: err?.name || null,
    errorCode: err?.code || err?.errno || null,
    message: message || err?.message || 'Unknown error',
    ...(meta ? { meta } : {}),
    stack: err?.stack ? err.stack.split('\n').slice(0, 12) : null,
  };

  const line = `${JSON.stringify(entry)}\n`;

  try {
    ensureLogsDir();
    fs.appendFileSync(getDailyLogFilePath(now), line, 'utf8');
  } catch (fsErr) {
    console.error('[ErrorLogger] Failed writing to disk:', fsErr.message);
  }

  // Also emit to stderr so Vercel / cloud log drains capture it immediately
  console.error(`[${entry.level}] [${entry.source}] ${entry.message}`, {
    statusCode: entry.statusCode,
    url: entry.url,
    errorCode: entry.errorCode,
  });
}
