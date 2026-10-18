# HackBuddy Backend

Express API backend for HackBuddy.

## Setup
1. `npm install`
2. Configure `.env` with `GOOGLE_CLIENT_ID` and `FRONTEND_ORIGINS`.
3. Ensure `.private/admins.json` exists or set `ADMIN_CONFIG_PATH` to point to a valid file.
4. `npm run dev`

## Deployment
Use `render.yaml` to deploy to Render automatically.
# API rate limiting

The backend uses `express-rate-limit` with these one-minute limits:

- All `/api` endpoints: 300 requests per client IP.
- `POST /api/auth/google`: 30 attempts per client IP, also subject to the API limit.
- `POST /api/team-requests`: 20 attempts per authenticated user, also subject to the API limit.

GET/HEAD health checks and OPTIONS preflights are excluded from the API quota.
Blocked requests return HTTP 429 with a JSON `error`, RateLimit headers and
Retry-After. Existing frontend error handling displays the JSON error message.
The server retains its existing production `trust proxy` setting; client-IP
limits depend on correct forwarding through Render/Vercel and can be shared by
users behind the same public IP. The per-user team-request quota is separate.

Counters live in each Node process and reset on restart. Before scaling to
multiple instances, use a shared store such as Redis so the quota is shared.
Run the integration checks with `node --test tests/rateLimit.test.js`.
