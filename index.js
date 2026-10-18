import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import session from 'express-session';
import pgSession from 'connect-pg-simple';
import { db, pool } from './db/index.js';
import { config } from './config/index.js';
import { apiLimiter, googleLoginLimiter } from './middleware/rateLimit.js';

import authRoutes from './routes/auth.js';
import profileRoutes from './routes/profile.js';
import discoverRoutes from './routes/discover.js';
import requestRoutes from './routes/requests.js';
import matchRoutes from './routes/matches.js';
import adminRoutes from './routes/admin.js';
import problemStatementRoutes from './routes/problem-statements.js';

async function startServer() {
  if (!config.databaseUrl) {
    console.error('DATABASE_URL is missing. Exiting...');
    process.exit(1);
  }

  try {
    const client = await pool.connect();
    client.release();
    console.log('Connected to PostgreSQL successfully.');
  } catch (err) {
    console.error('Failed to connect to PostgreSQL:', err);
    process.exit(1);
  }

  const app = express();

  if (config.nodeEnv === 'production' || config.crossSiteCookie) {
    app.set('trust proxy', 1);
  }

  app.use(helmet());

  const corsOptions = {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (config.frontendOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
    optionsSuccessStatus: 204
  };

  app.use(cors(corsOptions));
  app.options(/.*/, cors(corsOptions));

  // Reject excessive traffic before parsing bodies or accessing session storage.
  app.use('/api', apiLimiter);
  app.post('/api/auth/google', googleLoginLimiter);

  app.use(express.json());

  const PgStore = pgSession(session);
  const isSecureCookie = config.nodeEnv === 'production' || config.crossSiteCookie;

  app.use(session({
    store: new PgStore({
      pool,
      tableName: 'session'
    }),
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 30 * 24 * 60 * 60 * 1000,
      httpOnly: true,
      secure: isSecureCookie,
      sameSite: isSecureCookie ? 'none' : 'lax'
    }
  }));

  app.get('/api/health', async (req, res) => {
    try {
      await db.query('SELECT 1');
      res.json({ status: 'ok' });
    } catch (err) {
      res.status(500).json({ status: 'error', error: 'Database connection failed' });
    }
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/profiles', profileRoutes);
  app.use('/api/discover', discoverRoutes);
  app.use('/api/team-requests', requestRoutes);
  app.use('/api/matches', matchRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/problem-statements', problemStatementRoutes);

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(err.status || 500).json({
      error: config.nodeEnv === 'production' ? 'Internal server error' : err.message
    });
  });

  const server = app.listen(config.port, () => {
    console.log(`HackBuddy backend running on port ${config.port}`);
  });

  const shutdown = async () => {
    console.log('Shutting down gracefully...');
    server.close(async () => {
      console.log('HTTP server closed.');
      await pool.end();
      console.log('PostgreSQL pool closed.');
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer();
