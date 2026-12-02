import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import { logMajorError } from '../utils/errorLogger.js';

/**
 * Attaches a unique X-Request-Id to every request & response for end-to-end tracing.
 */
export function requestIdMiddleware(req, res, next) {
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && incoming.trim().length > 0 && incoming.length <= 128
      ? incoming.trim()
      : crypto.randomUUID();
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  return next();
}

const MAX_IN_FLIGHT = Number(process.env.MAX_IN_FLIGHT_REQUESTS || 100);
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || 25000);

let inFlight = 0;
let peakInFlight = 0;
let shedCount = 0;

/**
 * Concurrency bulkhead & load-shedding middleware.
 * Protects the Node.js event loop and MySQL pool from cascading overload
 * by rejecting excess concurrent requests with 503 + Retry-After.
 */
export function loadShedder(req, res, next) {
  if (req.path === '/api/health' || req.path === '/') {
    return next();
  }

  if (inFlight >= MAX_IN_FLIGHT) {
    shedCount += 1;
    logMajorError({
      level: 'CRITICAL',
      source: 'load-shedder',
      req,
      statusCode: 503,
      message: `Load shed triggered: ${inFlight}/${MAX_IN_FLIGHT} in-flight requests`,
    });
    res.setHeader('Retry-After', '2');
    return res.status(503).json({
      success: false,
      message: 'Server is experiencing high traffic. Please retry shortly.',
    });
  }

  inFlight += 1;
  if (inFlight > peakInFlight) peakInFlight = inFlight;

  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      inFlight = Math.max(0, inFlight - 1);
    }
  };

  res.on('finish', release);
  res.on('close', release);
  return next();
}

/**
 * Prevents slow/hung queries or sockets from pinning connections indefinitely.
 */
export function requestTimeout(req, res, next) {
  const timer = setTimeout(() => {
    if (!res.headersSent) {
      logMajorError({
        level: 'ERROR',
        source: 'request-timeout',
        req,
        statusCode: 504,
        message: `Request exceeded ${REQUEST_TIMEOUT_MS}ms timeout`,
      });
      res.status(504).json({
        success: false,
        message: 'Request timed out. Please try again.',
      });
    }
  }, REQUEST_TIMEOUT_MS);

  const clear = () => clearTimeout(timer);
  res.on('finish', clear);
  res.on('close', clear);
  return next();
}

/**
 * General API rate limiter (protects reads & polling endpoints).
 */
export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: Number(process.env.API_RATE_LIMIT_PER_MIN || 300),
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/api/health' || req.path === '/',
  message: {
    success: false,
    message: 'Too many requests. Please slow down and try again shortly.',
  },
});

/**
 * Stricter mutation rate limiter for write operations (POST/PATCH/PUT/DELETE).
 */
export const writeRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: Number(process.env.WRITE_RATE_LIMIT_PER_MIN || 120),
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS',
  message: {
    success: false,
    message: 'Too many write operations. Please wait a moment and try again.',
  },
});

export function getLoadStats() {
  return {
    inFlight,
    peakInFlight,
    maxInFlight: MAX_IN_FLIGHT,
    shedCount,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
  };
}
