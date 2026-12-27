import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { query, queryOne } from '../db.js';
import { createSessionToken, safeEqual } from '../lib/crypto.js';
import { recordAudit } from '../lib/audit.js';

const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 12;
const failedByIp = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = failedByIp.get(ip);
  if (!entry || now > entry.resetAt) return { allowed: true };
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

function noteFailedAttempt(ip: string) {
  const now = Date.now();
  const entry = failedByIp.get(ip);
  if (!entry || now > entry.resetAt) {
    failedByIp.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

async function lastLogin(offset = 0) {
  const row = await queryOne(
    'SELECT username, created_at FROM login_events WHERE success = true ORDER BY created_at DESC OFFSET $1 LIMIT 1',
    [offset]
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
    const ip = req.ip || 'unknown';
    const rl = checkRateLimit(ip);
    if (!rl.allowed) {
      return reply
        .code(429)
        .header('retry-after', String(rl.retryAfterSec || 60))
        .send({ error: `Too many failed login attempts. Try again in ${rl.retryAfterSec}s.` });
    }
    const { username, password } = (req.body || {}) as { username?: string; password?: string };
    const givenUser = String(username ?? '');
    const givenPass = String(password ?? '');
    const userOk = safeEqual(givenUser, config.adminUsername);
    const passOk = safeEqual(givenPass, config.adminPassword);
    if (!givenUser || !givenPass || !userOk || !passOk) {
      noteFailedAttempt(ip);
      await recordLogin(givenUser || '(empty)', ip, false);
      return reply.code(401).send({ error: 'Invalid username or password' });
    }
    failedByIp.delete(ip);
    const previous = await lastLogin(0);
    await recordLogin(config.adminUsername, ip, true);
    await recordAudit({
      actor: config.adminUsername,
      action: 'auth.login',
      targetType: 'session',
      targetName: config.adminUsername,
      detail: { ip },
    });
    const isHttps = req.headers['x-forwarded-proto'] === 'https' || req.protocol === 'https';
    reply.setCookie('rc_session', createSessionToken(), {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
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
    const prev = (await lastLogin(1)) || (await lastLogin(0));
    return { authenticated: true, user: config.adminUsername, lastLogin: prev };
  });
}

export const PUBLIC_API_PATHS = ['/api/health', '/api/auth/login', '/api/auth/logout'];
