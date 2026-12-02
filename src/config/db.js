import mysql from 'mysql2/promise';
import { env } from './env.js';

const POOL_LIMIT = Number(process.env.DB_POOL_LIMIT || 10);
const QUEUE_LIMIT = Number(process.env.DB_QUEUE_LIMIT || 50);

export const pool = mysql.createPool({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.database,
  ssl: env.db.ssl ? { rejectUnauthorized: false } : undefined,
  waitForConnections: true,
  connectionLimit: POOL_LIMIT,
  maxIdle: POOL_LIMIT,
  idleTimeout: 60000,
  queueLimit: QUEUE_LIMIT,
  connectTimeout: 10000,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  timezone: 'Z',
});

const RETRYABLE_MYSQL_ERRNOS = new Set([
  1213, // ER_LOCK_DEADLOCK
  1205, // ER_LOCK_WAIT_TIMEOUT
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs a callback inside a MySQL transaction with automatic rollback on failure
 * and jittered exponential backoff retry on transient deadlocks / lock waits.
 */
export async function withTransaction(callback, { retries = 3 } = {}) {
  let attempt = 0;

  while (true) {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await callback(connection);
      await connection.commit();
      return result;
    } catch (err) {
      try {
        await connection.rollback();
      } catch {
        // ignore rollback error if connection dropped
      }

      const isRetryable =
        RETRYABLE_MYSQL_ERRNOS.has(err?.errno) ||
        err?.code === 'ER_LOCK_DEADLOCK' ||
        err?.code === 'ER_LOCK_WAIT_TIMEOUT';

      if (isRetryable && attempt < retries) {
        attempt += 1;
        const backoffMs = 40 * 2 ** (attempt - 1) + Math.floor(Math.random() * 35);
        await sleep(backoffMs);
        continue;
      }

      throw err;
    } finally {
      connection.release();
    }
  }
}

export function getPoolStats() {
  const internal = pool.pool;
  return {
    limit: POOL_LIMIT,
    queueLimit: QUEUE_LIMIT,
    allConnections: internal?._allConnections?.length ?? 0,
    freeConnections: internal?._freeConnections?.length ?? 0,
    queuedRequests: internal?._connectionQueue?.length ?? 0,
  };
}

export async function testDbConnection() {
  const connection = await pool.getConnection();
  try {
    await connection.ping();
    return true;
  } finally {
    connection.release();
  }
}
