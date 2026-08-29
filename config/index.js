import dotenv from 'dotenv';

dotenv.config();

export const config = {
  port: process.env.PORT || 4000,
  nodeEnv: process.env.NODE_ENV || 'development',
  databaseUrl: process.env.DATABASE_URL,
  databaseSsl: process.env.DATABASE_SSL === 'true',
  frontendOrigins: (process.env.FRONTEND_ORIGINS || 'http://localhost:5173').split(',').map(o => o.trim()),
  googleClientId: process.env.GOOGLE_CLIENT_ID,
  emailAccessMode: process.env.EMAIL_ACCESS_MODE || 'all',
  allowedEmailDomain: process.env.ALLOWED_EMAIL_DOMAIN || 'vitstudent.ac.in',
  adminConfigPath: process.env.ADMIN_CONFIG_PATH || '.private/admins.json',
  sessionSecret: process.env.SESSION_SECRET || 'fallback_secret',
  crossSiteCookie: process.env.CROSS_SITE_COOKIE === 'true',
};
