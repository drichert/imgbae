import test from 'node:test';
import assert from 'node:assert/strict';
import fastify from 'fastify';
import { hashPassword, installAuth } from './auth.js';

test('unset password keeps existing access, invalid settings fail closed', async t => {
  const app = fastify();
  t.after(() => app.close());
  for (const invalid of ['', null, false, 'plaintext']) assert.throws(() => installAuth(app, invalid));
  installAuth(app, undefined);
  app.get('/api/roots', async () => ['gallery']);
  assert.deepEqual((await app.inject('/api/session')).json(), { enabled: false });
  assert.equal((await app.inject('/api/roots')).statusCode, 200);
});

test('protects media, writes and streams until login and revokes a session on logout', async t => {
  const app = fastify();
  t.after(() => app.close());
  const signal = installAuth(app, await hashPassword('test password'));
  let stream: AbortSignal | undefined;
  app.get('/api/status/stream', async req => { stream = signal(req); return 'ok'; });
  app.get('/api/image', async (_, reply) => reply.header('Cache-Control', 'private, max-age=300').send('image'));
  app.delete('/api/image', async () => 'deleted');
  assert.equal((await app.inject('/api/status/stream')).statusCode, 401);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/image' })).statusCode, 401);
  assert.equal((await app.inject('/api/image?path=test.png')).statusCode, 401);
  const login = (password: string) => app.inject({
    method: 'POST', url: '/api/session', payload: { password }, headers: { 'x-forwarded-proto': 'https' },
  });
  assert.equal((await login('incorrect')).statusCode, 401);
  const response = await login('test password');
  assert.equal(response.statusCode, 200);
  const raw = String(response.headers['set-cookie']);
  assert.match(raw, /HttpOnly; SameSite=Strict; Max-Age=43200; Secure/);
  const headers = { cookie: raw.split(';')[0] };
  const image = await app.inject({ url: '/api/image', headers });
  assert.equal(image.body, 'image');
  assert.equal(image.headers['cache-control'], 'private, no-store');
  assert.equal((await app.inject({ url: '/api/image', headers: { ...headers, 'sec-fetch-site': 'cross-site' } })).statusCode, 403);
  await app.inject({ url: '/api/status/stream', headers });
  assert.equal(stream?.aborted, false);
  await app.inject({ method: 'DELETE', url: '/api/session', headers });
  assert.equal(stream?.aborted, true);
  assert.equal((await app.inject({ url: '/api/image', headers })).statusCode, 401);
});
