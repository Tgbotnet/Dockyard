import fs from 'node:fs';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { config } from './config.js';
import { initDb, query, queryOne } from './db.js';
import { docker, removeContainerById, syncSelectiveProxyNetworks } from './lib/docker.js';
import { reconcileDeployments, reconcileSingleDeployment } from './lib/reconcile.js';
import { redis, newRedis, CHANNELS, publish, pingRedisWithTimeout } from './lib/redis.js';
import { verifySessionToken } from './lib/crypto.js';
import { authRoutes, PUBLIC_API_PATHS } from './routes/auth.js';
import { projectRoutes } from './routes/projects.js';
import { serviceRoutes } from './routes/services.js';
import { variableRoutes } from './routes/variables.js';
import { volumeRoutes } from './routes/volumes.js';
import { templateRoutes } from './routes/templates.js';
import { webhookRoutes } from './routes/webhooks.js';
import { edgeRoutes } from './routes/edges.js';
import { healthRoutes } from './routes/health.js';
import { detectRoutes } from './routes/detect.js';
import { insightRoutes } from './routes/insights.js';
import { proxyRoutes } from './routes/proxy.js';
import { getTunnelStatus, startCloudflareTunnelWatchdog } from './lib/tunnel.js';
import { getSelectiveProxyStatus, initSelectiveProxy } from './lib/selective-proxy.js';
import { cancelDeployment } from './lib/deploy.js';
import { recordAudit } from './lib/audit.js';

function parseCookieHeader(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function isAuthedReq(req: any): boolean {
  if (req.cookies?.rc_session && verifySessionToken(req.cookies.rc_session)) return true;
  const parsed = parseCookieHeader(req.headers?.cookie);
  return Boolean(parsed.rc_session && verifySessionToken(parsed.rc_session));
}

const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'info' }, bodyLimit: 5 * 1024 * 1024 });

// Keep the API alive on stray async errors (e.g. a failed dockerode stream).
process.on('uncaughtException', (err) => {
  console.error('[api] uncaughtException:', err?.stack || err);
});
process.on('unhandledRejection', (err: any) => {
  console.error('[api] unhandledRejection:', err?.stack || err);
});

async function main() {
  await initDb();
  startCloudflareTunnelWatchdog();
  await initSelectiveProxy();
  void syncSelectiveProxyNetworks();

  await app.register(cors, {
    origin: true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  await app.register(cookie);

  // Keep the raw body so GitHub webhook signatures can be verified.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as any).rawBody = body;
    if (typeof body === 'string' && body.trim().length === 0) return done(null, {});
    try {
      done(null, JSON.parse(body as string));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  // Avoid Fastify 415 "Unsupported Media Type" when proxies/browsers send empty POSTs
  // (e.g. logout, CF sync, verify) with missing or text/plain Content-Type.
  app.addContentTypeParser('*', { parseAs: 'string' }, (req, body, done) => {
    const raw = typeof body === 'string' ? body : '';
    (req as any).rawBody = raw;
    if (!raw.trim()) return done(null, {});
    try {
      done(null, JSON.parse(raw));
    } catch {
      done(null, {});
    }
  });

  await app.register(websocket);

  // ---- auth gate ----
  app.addHook('onRequest', async (req, reply) => {
    const rawUrl = req.raw.url || '';
    const pathname = rawUrl.split('?')[0];
    if (!pathname.startsWith('/api/')) return;
    if (PUBLIC_API_PATHS.includes(pathname)) return;
    if (pathname.startsWith('/api/webhooks/github/')) return;
    if (isAuthedReq(req)) return;
    return reply.code(401).send({ error: 'Not authenticated' });
  });

  // ---- health ----
  app.get('/api/health', async () => {
    const result: Record<string, any> = { ok: true, time: new Date().toISOString() };
    try {
      await query('SELECT 1');
      result.postgres = 'ok';
    } catch (err: any) {
      result.postgres = `error: ${err.message}`;
      result.ok = false;
    }
    try {
      result.docker = (await docker.ping()) ? 'ok' : 'error';
    } catch (err: any) {
      result.docker = `error: ${err.message}`;
      result.ok = false;
    }
    try {
      result.redis = (await pingRedisWithTimeout(2500)) === 'PONG' ? 'ok' : 'error';
    } catch (err: any) {
      result.redis = `error: ${err.message}`;
      result.ok = false;
    }
    try {
      result.cloudflareTunnel = await getTunnelStatus();
    } catch (err: any) {
      result.cloudflareTunnel = `error: ${err.message}`;
    }
    const proxy = getSelectiveProxyStatus();
    result.selectiveProxy = { enabled: proxy.enabled, configured: proxy.configured };
    return result;
  });

  await app.register(authRoutes);
  await app.register(projectRoutes);
  await app.register(serviceRoutes);
  await app.register(variableRoutes);
  await app.register(volumeRoutes);
  await app.register(templateRoutes);
  await app.register(webhookRoutes);
  await app.register(edgeRoutes);
  await app.register(healthRoutes);
  await app.register(detectRoutes);
  await app.register(insightRoutes);
  await app.register(proxyRoutes);

  // ---- deployments ----
  app.get('/api/deployments/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = await queryOne('SELECT * FROM deployments WHERE id = $1', [id]);
    if (!row) return reply.code(404).send({ error: 'Deployment not found' });
    return row;
  });

  app.get('/api/deployments/:id/logs', async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = (req.query || {}) as { q?: string; limit?: string; offset?: string; download?: string };
    const dep = await queryOne('SELECT id, service_id FROM deployments WHERE id = $1', [id]);
    if (!dep) return reply.code(404).send({ error: 'Deployment not found' });
    const limit = Math.min(5000, Math.max(1, Number(q.limit || 2000)));
    const offset = Math.max(0, Number(q.offset || 0));
    const search = q.q?.trim();
    const rows = search
      ? await query(
          `SELECT id, message, created_at FROM build_logs
            WHERE deployment_id = $1 AND message ILIKE $2
            ORDER BY id ASC LIMIT $3 OFFSET $4`,
          [id, `%${search}%`, limit, offset]
        )
      : await query(
          `SELECT id, message, created_at FROM build_logs
            WHERE deployment_id = $1
            ORDER BY id ASC LIMIT $2 OFFSET $3`,
          [id, limit, offset]
        );
    if (q.download === '1') {
      reply
        .header('content-type', 'text/plain; charset=utf-8')
        .header('content-disposition', `attachment; filename="build-${id.slice(0, 8)}.log"`);
      return rows.map((r: any) => `[${new Date(r.created_at).toISOString()}] ${r.message}`).join('\n');
    }
    return rows;
  });

  app.post('/api/deployments/:id/cancel', async (req, reply) => {
    const { id } = req.params as { id: string };
    const dep = await queryOne('SELECT * FROM deployments WHERE id = $1', [id]);
    if (!dep) return reply.code(404).send({ error: 'Deployment not found' });
    const cancelled = await cancelDeployment(id);
    if (!cancelled) {
      return reply.code(409).send({ error: 'Deployment is not currently queued, building, or deploying' });
    }
    await recordAudit({
      action: 'deployment.cancel',
      targetType: 'deployment',
      targetId: id,
      environmentId: dep.environment_id,
    });
    return { ok: true };
  });

  // Remove a deployment record. Its container is removed first so a deleted
  // deployment can never leave a running container behind; the active deployment
  // is refused unless the caller asks for it explicitly (force), because deleting
  // it would leave the service without a running deployment.
  app.delete('/api/deployments/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const force = (req.query as any)?.force === 'true';
    const dep = await queryOne('SELECT * FROM deployments WHERE id = $1', [id]);
    if (!dep) return reply.code(404).send({ error: 'Deployment not found' });
    if (dep.status === 'active' && !force) {
      return reply.code(409).send({
        error: 'This deployment is active. Stop the service or deploy a newer version before deleting it.',
      });
    }
    if (dep.container_id) {
      await removeContainerById(dep.container_id);
    }
    await query('DELETE FROM deployments WHERE id = $1', [id]);
    await publish(
      CHANNELS.envEvents(dep.environment_id),
      JSON.stringify({ type: 'deployment', serviceId: dep.service_id, status: 'removed', deploymentId: id })
    );
    return { ok: true };
  });

  // ---- WebSocket: live build logs (authenticated, race-free subscribe-then-replay) ----
  app.get('/ws/build/:deploymentId', { websocket: true }, async (socket, req) => {
    if (!isAuthedReq(req)) {
      socket.send(JSON.stringify({ type: 'error', message: 'Not authenticated' }));
      socket.close(4401, 'Unauthorized');
      return;
    }
    const { deploymentId } = req.params as { deploymentId: string };
    let sub: ReturnType<typeof newRedis> | null = null;
    let statusTimer: NodeJS.Timeout | null = null;
    try {
      const channel = CHANNELS.buildLogs(deploymentId);
      const buffered: string[] = [];
      let replayed = false;

      sub = newRedis();
      await sub.subscribe(channel);
      sub.on('message', (_ch: string, message: string) => {
        if (!replayed) {
          buffered.push(message);
          return;
        }
        if (socket.readyState !== 1) return;
        try {
          const parsed = JSON.parse(message);
          socket.send(JSON.stringify({ type: 'log', ts: parsed.ts, line: parsed.line, stream: 'build' }));
        } catch {
          socket.send(JSON.stringify({ type: 'log', ts: new Date().toISOString(), line: message, stream: 'build' }));
        }
      });

      const history = await query(
        'SELECT message, created_at FROM build_logs WHERE deployment_id = $1 ORDER BY id ASC',
        [deploymentId]
      );
      const seen = new Set<string>();
      for (const row of history) {
        seen.add(`${row.message}`);
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'log', ts: row.created_at, line: row.message, stream: 'build' }));
        }
      }
      replayed = true;
      for (const msg of buffered) {
        try {
          const parsed = JSON.parse(msg);
          if (seen.has(`${parsed.line}`)) {
            seen.delete(`${parsed.line}`);
            continue;
          }
          if (socket.readyState === 1) {
            socket.send(JSON.stringify({ type: 'log', ts: parsed.ts, line: parsed.line, stream: 'build' }));
          }
        } catch {
          /* ignore */
        }
      }

      let lastStatus = '';
      const pushStatus = async () => {
        const dep = await queryOne('SELECT status FROM deployments WHERE id = $1', [deploymentId]).catch(() => null);
        const st = dep?.status || 'unknown';
        if (st !== lastStatus && socket.readyState === 1) {
          lastStatus = st;
          socket.send(JSON.stringify({ type: 'status', status: st }));
        }
        if (['active', 'failed', 'crashed', 'stopped', 'removed', 'rolled_back'].includes(st) && statusTimer) {
          clearInterval(statusTimer);
          statusTimer = null;
        }
      };
      await pushStatus();
      if (!['active', 'failed', 'crashed', 'stopped', 'removed', 'rolled_back'].includes(lastStatus)) {
        statusTimer = setInterval(() => void pushStatus(), 1500);
      }
    } catch (err: any) {
      try {
        socket.send(JSON.stringify({ type: 'error', message: err.message }));
      } catch {
        /* socket closed */
      }
    }
    const cleanup = () => {
      if (statusTimer) {
        clearInterval(statusTimer);
        statusTimer = null;
      }
      if (sub) {
        sub.unsubscribe(CHANNELS.buildLogs(deploymentId)).catch(() => {});
        sub.quit().catch(() => {});
        sub = null;
      }
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  // ---- WebSocket: live environment events (instant canvas/inspector updates) ----
  app.get('/ws/events/:environmentId', { websocket: true }, async (socket, req) => {
    if (!isAuthedReq(req)) {
      socket.close(4401, 'Unauthorized');
      return;
    }
    const { environmentId } = req.params as { environmentId: string };
    const channel = CHANNELS.envEvents(environmentId);
    const sub = newRedis();
    try {
      await sub.subscribe(channel);
      sub.on('message', (_ch: string, message: string) => {
        if (socket.readyState === 1) socket.send(message);
      });
    } catch {
      /* ignore */
    }
    const cleanup = () => {
      sub.unsubscribe(channel).catch(() => {});
      sub.quit().catch(() => {});
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  // ---- WebSocket: live runtime logs (authenticated) ----
  app.get('/ws/logs/:serviceId', { websocket: true }, async (socket, req) => {
    if (!isAuthedReq(req)) {
      socket.send(JSON.stringify({ type: 'error', message: 'Not authenticated' }));
      socket.close(4401, 'Unauthorized');
      return;
    }
    const { serviceId } = req.params as { serviceId: string };
    const envId = (req.query as any)?.environmentId as string | undefined;
    const tail = Math.min(1000, Math.max(10, Number((req.query as any)?.tail || 200)));
    let stream: NodeJS.ReadableStream | null = null;
    try {
      const dep =
        (envId &&
          (await queryOne(
            `SELECT * FROM deployments WHERE service_id = $1 AND environment_id = $2 AND status = 'active'
              ORDER BY created_at DESC LIMIT 1`,
            [serviceId, envId]
          ))) ||
        (await queryOne(
          `SELECT d.* FROM deployments d JOIN environments e ON e.id = d.environment_id
            WHERE d.service_id = $1 AND d.status = 'active' AND e.is_default = true
            ORDER BY d.created_at DESC LIMIT 1`,
          [serviceId]
        ));
      if (!dep?.container_id) {
        socket.send(JSON.stringify({ type: 'info', message: 'No running container. Deploy the service first.' }));
        return;
      }
      const container = docker.getContainer(dep.container_id);
      let info: any = null;
      try {
        info = await container.inspect();
      } catch (err: any) {
        if (err?.statusCode === 404) {
          const svcRow = await queryOne<{ name: string; restart_policy: string | null }>(
            'SELECT name, restart_policy FROM services WHERE id = $1',
            [serviceId]
          );
          await reconcileSingleDeployment(
            {
              id: dep.id,
              service_id: dep.service_id,
              environment_id: dep.environment_id,
              container_id: dep.container_id,
              container_name: dep.container_name,
              service_name: svcRow?.name || serviceId,
              restart_policy: svcRow?.restart_policy || 'unless-stopped',
              docker_id: dep.docker_id || null,
            },
            false
          );
          socket.send(
            JSON.stringify({
              type: 'info',
              message: 'Container not found (removed or lost after restart). Status updated to Stopped — click Redeploy to start it.',
            })
          );
          return;
        }
        throw err;
      }
      if (!info.State.Running) {
        const svcRow = await queryOne<{ name: string; restart_policy: string | null }>(
          'SELECT name, restart_policy FROM services WHERE id = $1',
          [serviceId]
        );
        const result = await reconcileSingleDeployment(
          {
            id: dep.id,
            service_id: dep.service_id,
            environment_id: dep.environment_id,
            container_id: dep.container_id,
            container_name: dep.container_name,
            service_name: svcRow?.name || serviceId,
            restart_policy: svcRow?.restart_policy || 'unless-stopped',
            docker_id: dep.docker_id || null,
          },
          true
        );
        if (result === 'restarted') {
          socket.send(JSON.stringify({ type: 'info', message: 'Container was stopped — restarted automatically.' }));
          info = await container.inspect();
        } else {
          socket.send(
            JSON.stringify({
              type: 'info',
              message: `Container is not running (state: ${info.State.Status}). Status synced to ${result}. Click Restart or Redeploy to start it.`,
            })
          );
          return;
        }
      }
      const tty = Boolean(info.Config?.Tty);
      const logStream = (await container.logs({
        follow: true,
        stdout: true,
        stderr: true,
        tail,
        timestamps: true,
      } as any)) as unknown as NodeJS.ReadableStream;
      stream = logStream;

      let buffer = Buffer.alloc(0);
      const emit = (streamType: number, text: string) => {
        if (socket.readyState !== 1) return;
        for (const rawLine of text.split(/\r?\n/)) {
          if (!rawLine) continue;
          const m = rawLine.match(/^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s?(.*)$/);
          const ts = m ? m[1] : new Date().toISOString();
          const line = m ? m[2] : rawLine;
          if (line.length === 0) continue;
          socket.send(
            JSON.stringify({ type: 'log', ts, line, stream: streamType === 2 ? 'stderr' : 'stdout' })
          );
        }
      };
      logStream.on('data', (chunk: Buffer) => {
        if (tty) {
          emit(1, chunk.toString('utf8'));
          return;
        }
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 8) {
          const streamType = buffer[0];
          const size = buffer.readUInt32BE(4);
          if (buffer.length < 8 + size) break;
          const payload = buffer.subarray(8, 8 + size).toString('utf8');
          buffer = buffer.subarray(8 + size);
          emit(streamType, payload);
        }
      });
      logStream.on('error', () => {
        /* container stopped */
      });
      logStream.on('end', () => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'info', message: 'Log stream ended.' }));
        }
      });
    } catch (err: any) {
      try {
        socket.send(JSON.stringify({ type: 'error', message: err.message }));
      } catch {
        /* closed */
      }
    }
    socket.on('close', () => {
      try {
        (stream as any)?.destroy?.();
      } catch {
        /* ignore */
      }
    });
  });

  // ---- WebSocket: interactive container shell (authenticated) ----
  app.get('/ws/exec/:serviceId', { websocket: true }, async (socket, req) => {
    if (!isAuthedReq(req)) {
      socket.send(JSON.stringify({ type: 'error', message: 'Not authenticated' }));
      socket.close(4401, 'Unauthorized');
      return;
    }
    const { serviceId } = req.params as { serviceId: string };
    const envId = (req.query as any)?.environmentId as string | undefined;
    let execStream: any = null;
    try {
      const dep =
        (envId &&
          (await queryOne(
            `SELECT container_id FROM deployments WHERE service_id = $1 AND environment_id = $2 AND status = 'active'
              ORDER BY created_at DESC LIMIT 1`,
            [serviceId, envId]
          ))) ||
        (await queryOne(
          `SELECT d.container_id FROM deployments d JOIN environments e ON e.id = d.environment_id
            WHERE d.service_id = $1 AND d.status = 'active' AND e.is_default = true
            ORDER BY d.created_at DESC LIMIT 1`,
          [serviceId]
        ));
      if (!dep?.container_id) {
        socket.send(JSON.stringify({ type: 'error', message: 'No running container for this service.' }));
        socket.close();
        return;
      }
      const container = docker.getContainer(dep.container_id);
      const exec = await container.exec({
        AttachStdin: true,
        AttachStdout: true,
        AttachStderr: true,
        Tty: true,
        Cmd: ['/bin/sh', '-c', 'if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi'],
      });
      execStream = await exec.start({ hijack: true, stdin: true, Tty: true });
      socket.send(JSON.stringify({ type: 'ready' }));

      execStream.on('data', (chunk: Buffer) => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'output', data: chunk.toString('utf8') }));
        }
      });
      execStream.on('end', () => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'exit' }));
          socket.close();
        }
      });
      execStream.on('error', (err: any) => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'error', message: err?.message || 'Exec error' }));
        }
      });

      socket.on('message', (raw: any) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'input' && typeof msg.data === 'string' && execStream) {
            execStream.write(msg.data);
          } else if (msg.type === 'resize' && msg.cols && msg.rows) {
            exec.resize({ w: Number(msg.cols), h: Number(msg.rows) }).catch(() => {});
          }
        } catch {
          /* ignore malformed frame */
        }
      });
    } catch (err: any) {
      if (socket.readyState === 1) {
        socket.send(JSON.stringify({ type: 'error', message: err?.message || String(err) }));
      }
    }
    const cleanup = () => {
      try {
        execStream?.end?.();
        execStream?.destroy?.();
      } catch {
        /* ignore */
      }
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  // ---- static web UI (production build) ----
  const indexHtml = `${config.webDist}/index.html`;
  if (config.serveWeb && fs.existsSync(indexHtml)) {
    await app.register(fastifyStatic, {
      root: config.webDist,
      wildcard: false,
      // Our setHeaders sets cache-control itself; the plugin default (max-age=0)
      // would otherwise overwrite it.
      cacheControl: false,
      setHeaders(res, filePath) {
        // Hashed asset filenames change on every build, so they can be cached hard.
        // index.html must never be cached: it is what points the browser at the
        // current asset names, and a cached copy keeps loading the old UI.
        if (/[\\/]assets[\\/]/.test(filePath)) {
          res.setHeader('cache-control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('cache-control', 'no-cache, no-store, must-revalidate');
        }
      },
    });
    app.setNotFoundHandler((req, reply) => {
      const url = req.raw.url || '';
      // Never answer an API call, a socket, or a missing static file with the
      // SPA shell. A stale page asking for an old asset name must get a real 404
      // (so it reloads) instead of HTML with status 200.
      if (
        url.startsWith('/api/') ||
        url.startsWith('/ws/') ||
        url.startsWith('/assets/') ||
        /\.[a-z0-9]+(\?|$)/i.test(url)
      ) {
        return reply.code(404).send({ error: 'Not found' });
      }
      if (req.method === 'GET') return reply.type('text/html').sendFile('index.html');
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  await app.listen({ port: config.port, host: config.host });
  console.log(`[api] listening on http://${config.host}:${config.port}`);
  void reconcileDeployments(true);
}

main().catch((err) => {
  console.error('[api] fatal:', err);
  process.exit(1);
});
