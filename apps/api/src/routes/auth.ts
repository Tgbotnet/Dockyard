import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { query, queryOne } from '../db.js';
import { createSessionToken, safeEqual } from '../lib/crypto.js';

async function lastLogin() {
  const row = await queryOne(
    "SELECT username, created_at FROM login_events WHERE success = true ORDER BY created_at DESC LIMIT 1"
  );
  return row ? { username: row.username, at: row.created_at } : null;
}

async function recordLogin(username: string, ip: string | undefined, success: boolean) {
  try {
    await query('INSERT INTO login_events (username, ip, success) VALUES ($1, $2, $3)', [
      username.slice(0, 120),
      ip || null,
      success,
    ]);
  } catch {
    /* login audit row is best-effort */
  }
}

export async function authRoutes(app: FastifyInstance) {
  app.post('/api/auth/login', async (req, reply) => {
    const { username, password } = (req.body || {}) as { username?: string; password?: string };
    const givenUser = String(username ?? '');
    const givenPass = String(password ?? '');
    const userOk = safeEqual(givenUser, config.adminUsername);
    const passOk = safeEqual(givenPass, config.adminPassword);
    if (!givenUser || !givenPass || !userOk || !passOk) {
      await recordLogin(givenUser || '(empty)', req.ip, false);
      return reply.code(401).send({ error: 'Invalid username or password' });
    }
    const previous = await lastLogin();
    await recordLogin(config.adminUsername, req.ip, true);
    reply.setCookie('rc_session', createSessionToken(), {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
    return { ok: true, user: config.adminUsername, lastLogin: previous };
  });

  app.post('/api/auth/logout', async (_req, reply) => {
    reply.clearCookie('rc_session', { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async () => {
    return { authenticated: true, user: config.adminUsername, lastLogin: await lastLogin() };
  });
}

export const PUBLIC_API_PATHS = ['/api/health', '/api/auth/login', '/api/auth/logout', '/api/webhooks/'];
