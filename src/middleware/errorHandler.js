import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { logMajorError } from '../utils/errorLogger.js';

export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

export function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: err.errors.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  const statusCode = err.statusCode || 500;
  const isDbError = Boolean(err?.errno || err?.sqlState || err?.code?.startsWith?.('ER_'));

  // Log all major errors (5xx, database failures, deadlocks, or critical server faults)
  if (statusCode >= 500 || isDbError) {
    logMajorError({
      level: statusCode >= 500 ? 'CRITICAL' : 'ERROR',
      source: 'express-http',
      err,
      req,
      statusCode,
    });
  }

  const payload = {
    success: false,
    message: err.message || 'Internal server error',
  };

  if (err.details) {
    payload.errors = err.details;
  }

  if (!env.isProd && statusCode >= 500) {
    payload.stack = err.stack;
  }

  return res.status(statusCode).json(payload);
}
