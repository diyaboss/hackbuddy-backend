import { rateLimit, ipKeyGenerator } from 'express-rate-limit';

// In-memory counters suit the current single-instance deployment. A shared
// store is needed before running multiple backend instances.
export function createRateLimiters({
  windowMs = 60_000,
  apiLimit = 300,
  loginLimit = 30,
  requestLimit = 20,
} = {}) {
  const common = {
    windowMs,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  };

  return {
    apiLimiter: rateLimit({
      ...common,
      limit: apiLimit,
      skip: (req) => req.method === 'OPTIONS' ||
        (['GET', 'HEAD'].includes(req.method) && /^\/health\/?$/.test(req.path)),
      message: { error: 'Too many API requests. Please wait a minute and try again.' },
    }),
    googleLoginLimiter: rateLimit({
      ...common,
      limit: loginLimit,
      message: { error: 'Too many sign-in attempts. Please wait a minute and try again.' },
    }),
    teamRequestLimiter: rateLimit({
      ...common,
      limit: requestLimit,
      // Installed after requireAuth: users sharing a network get separate quotas.
      keyGenerator: (req) => req.user?.id != null
        ? `user:${req.user.id}`
        : `ip:${ipKeyGenerator(req.ip)}`,
      message: { error: 'Too many team requests. Please wait a minute and try again.' },
    }),
  };
}

export const { apiLimiter, googleLoginLimiter, teamRequestLimiter } = createRateLimiters();
