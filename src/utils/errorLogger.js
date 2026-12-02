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
 * Returns ISO-8601 week identifier like "2026-W49".
 */
export function getIsoWeekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7; // Monday = 1 .. Sunday = 7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function getWeeklyLogFilePath(date = new Date()) {
  return path.join(LOGS_DIR, `errors-${getIsoWeekKey(date)}.log`);
}

function ensureLogsDir() {
  if (!fs.existsSync(LOGS_DIR)) {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  }
}

/**
 * Logs major server/database/concurrency errors into a weekly rotating log file.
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
    week: getIsoWeekKey(now),
    level,
    source,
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
    fs.appendFileSync(getWeeklyLogFilePath(now), line, 'utf8');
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
