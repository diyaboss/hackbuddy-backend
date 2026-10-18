import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { createRateLimiters } from '../middleware/rateLimit.js';

async function serve(t, configure) {
  const app = express();
  configure(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  return (path, options) => fetch(`${base}${path}`, options);
}

test('concurrent API traffic receives JSON 429 responses and retry headers', async (t) => {
  const { apiLimiter } = createRateLimiters({ apiLimit: 3 });
  const request = await serve(t, (app) => {
    app.use('/api', apiLimiter);
    app.get('/api/discover', (_req, res) => res.json([]));
  });
  const responses = await Promise.all(Array.from({ length: 8 }, () => request('/api/discover')));
  assert.equal(responses.filter((res) => res.status === 200).length, 3);
  const blocked = responses.filter((res) => res.status === 429);
  assert.equal(blocked.length, 5);
  assert.ok(Number(blocked[0].headers.get('retry-after')) > 0);
  assert.ok(blocked[0].headers.get('ratelimit'));
  assert.equal(typeof (await blocked[0].json()).error, 'string');
});

test('health probes and preflight requests do not consume the API quota', async (t) => {
  const { apiLimiter } = createRateLimiters({ apiLimit: 1 });
  const request = await serve(t, (app) => {
    app.use('/api', apiLimiter);
    app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
    app.options('/api/discover', (_req, res) => res.sendStatus(204));
    app.get('/api/discover', (_req, res) => res.json([]));
  });
  for (let i = 0; i < 3; i++) {
    assert.equal((await request('/api/health')).status, 200);
    assert.equal((await request('/api/discover', { method: 'OPTIONS' })).status, 204);
  }
  assert.equal((await request('/api/discover')).status, 200);
  assert.equal((await request('/api/discover')).status, 429);
  assert.equal((await request('/api/health')).status, 200);
});

test('Google login has a separate tighter quota without blocking session checks', async (t) => {
  const { apiLimiter, googleLoginLimiter } = createRateLimiters({ loginLimit: 2 });
  const request = await serve(t, (app) => {
    app.use('/api', apiLimiter);
    app.post('/api/auth/google', googleLoginLimiter, (_req, res) => res.json({ ok: true }));
    app.get('/api/auth/me', (_req, res) => res.status(401).json({ error: 'Not authenticated' }));
  });
  assert.equal((await request('/api/auth/google', { method: 'POST' })).status, 200);
  assert.equal((await request('/api/auth/google', { method: 'POST' })).status, 200);
  assert.equal((await request('/api/auth/google', { method: 'POST' })).status, 429);
  assert.equal((await request('/api/auth/me')).status, 401);
});

test('team-request quotas are isolated by authenticated user on the same network', async (t) => {
  const { teamRequestLimiter } = createRateLimiters({ requestLimit: 1 });
  const request = await serve(t, (app) => {
    // Test-only identity injection; production uses requireAuth.
    app.post('/api/team-requests', (req, _res, next) => {
      req.user = { id: req.headers['x-test-user'] };
      next();
    }, teamRequestLimiter, (_req, res) => res.json({ ok: true }));
  });
  const send = (id) => request('/api/team-requests', { method: 'POST', headers: { 'x-test-user': id } });
  assert.equal((await send('a')).status, 200);
  assert.equal((await send('a')).status, 429);
  assert.equal((await send('b')).status, 200);
});
