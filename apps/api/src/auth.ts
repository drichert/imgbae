import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';

const lifetime = 12 * 60 * 60 * 1000;

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function hashPassword(password: string) {
  if (!password.trim() || password.length > 1024) throw new Error('Use a nonblank password up to 1024 characters.');
  const salt = randomBytes(16).toString('hex');
  return 'scrypt-v1:' + salt + ':' + (await derive(password, salt)).toString('hex');
}

function token(request: FastifyRequest) {
  return request.headers.cookie?.match(/(?:^|;\s*)imgbae_session=([a-f0-9]{64})(?:;|$)/)?.[1] ?? '';
}

function cookie(request: FastifyRequest, value: string) {
  const secure = request.protocol === 'https' || request.headers['x-forwarded-proto'] === 'https';
  return 'imgbae_session=' + value + '; Path=/api; HttpOnly; SameSite=Strict; Max-Age='
    + (value ? lifetime / 1000 : 0) + (secure ? '; Secure' : '');
}

export function installAuth(app: FastifyInstance, hash: unknown) {
  if (hash === undefined) {
    app.get('/api/session', async () => ({ enabled: false }));
    return () => undefined;
  }
  if (typeof hash !== 'string' || !/^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{64}$/.test(hash)) {
    throw new Error('Invalid passwordHash or IMGBAE_PASSWORD_HASH. Generate it with npm run password.');
  }
  const [, salt, expected] = hash.split(':');
  const sessions = new Map<string, { expires: number; controller: AbortController; timer: NodeJS.Timeout }>();

  function revoke(id: string) {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    clearTimeout(session.timer);
    session.controller.abort();
  }
  app.addHook('onClose', async () => sessions.forEach((_, id) => revoke(id)));

  function current(request: FastifyRequest) {
    const id = token(request);
    const session = sessions.get(id);
    if (session && session.expires <= Date.now()) revoke(id);
    else return session;
  }

  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const site = request.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') {
      return reply.code(403).send({ error: 'Access denied' });
    }
    if (request.routeOptions.url !== '/api/session' && !current(request)) {
      return reply.code(401).send({ error: 'Sign in required' });
    }
  });
  // Override the gallery's normal five-minute cache on protected media.
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('Cache-Control', 'private, no-store');
    return payload;
  });

  const status = (request: FastifyRequest) => ({
    enabled: true, remainingMs: Math.max(0, (current(request)?.expires ?? 0) - Date.now()),
  });
  app.get('/api/session', async request => status(request));

  // Limit the shared password across all clients, including behind a loopback proxy.
  let attempts: number[] = [];
  let checking = false;
  app.post<{ Body: { password?: unknown } }>('/api/session', { bodyLimit: 8192 }, async (request, reply) => {
    const password = request.body?.password;
    if (typeof password !== 'string' || !password || password.length > 1024) {
      return reply.code(400).send({ error: 'Enter a password' });
    }
    const now = Date.now();
    attempts = attempts.filter(time => time > now - 60_000);
    if (checking || attempts.length >= 10) {
      return reply.code(429).send({ error: 'Too many attempts. Try again in a minute.' });
    }
    checking = true;
    attempts.push(now);
    try {
      if (!timingSafeEqual(await derive(password, salt), Buffer.from(expected, 'hex'))) {
        return reply.code(401).send({ error: 'Incorrect password' });
      }
    } finally {
      checking = false;
    }
    attempts = [];
    revoke(token(request));
    if (sessions.size >= 128) revoke(sessions.keys().next().value!);
    const id = randomBytes(32).toString('hex');
    const timer = setTimeout(() => revoke(id), lifetime).unref();
    sessions.set(id, { expires: Date.now() + lifetime, controller: new AbortController(), timer });
    reply.header('Set-Cookie', cookie(request, id));
    return { enabled: true, remainingMs: lifetime };
  });
  app.delete('/api/session', async (request, reply) => {
    revoke(token(request));
    reply.header('Set-Cookie', cookie(request, ''));
    return status(request);
  });

  return (request: FastifyRequest) => current(request)?.controller.signal;
}
