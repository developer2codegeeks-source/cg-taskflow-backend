import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { getPoolStats, testDbConnection } from './config/db.js';
import {
  apiRateLimiter,
  getLoadStats,
  loadShedder,
  requestIdMiddleware,
  requestTimeout,
  writeRateLimiter,
} from './middleware/loadManager.js';
import authRoutes from './routes/auth.routes.js';
import userRoutes from './routes/user.routes.js';
import workspaceRoutes from './routes/workspace.routes.js';
import boardRoutes from './routes/board.routes.js';
import listRoutes from './routes/list.routes.js';
import cardRoutes from './routes/card.routes.js';
import notificationRoutes from './routes/notification.routes.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

const app = express();

app.set('trust proxy', 1);
app.set('etag', 'strong');

const allowedOrigins = env.frontendUrl
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(requestIdMiddleware);
app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin) || (!env.isProd && origin === 'http://localhost:5173')) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '6mb' }));
app.use(cookieParser());
app.use(loadShedder);
app.use(requestTimeout);
app.use('/api', apiRateLimiter);
app.use('/api', writeRateLimiter);

app.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    message: 'CodeGeeks Tasks API is running',
    endpoints: {
      health: '/api/health',
      auth: '/api/auth',
      users: '/api/users',
      workspaces: '/api/workspaces',
      boards: '/api/boards',
      lists: '/api/lists',
      cards: '/api/cards',
      notifications: '/api/notifications',
    },
  });
});

app.get('/api/health', async (_req, res) => {
  try {
    await testDbConnection();
    res.status(200).json({
      success: true,
      status: 'ok',
      database: 'connected',
      load: getLoadStats(),
      dbPool: getPoolStats(),
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      status: 'degraded',
      database: 'disconnected',
      message: env.isProd ? 'Database connection failed' : err.message,
    });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/workspaces', workspaceRoutes);
app.use('/api/boards', boardRoutes);
app.use('/api/lists', listRoutes);
app.use('/api/cards', cardRoutes);
app.use('/api/notifications', notificationRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
