import dns from 'node:dns/promises';
import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { isValidHost, normalizeName, defaultDomain } from '@railclone/shared';
import { ensureVolume, removeVolume } from '../lib/docker.js';
import { config } from '../config.js';
import { recordAudit } from '../lib/audit.js';
import { createDeployment } from '../lib/deploy.js';
import {
  buildDnsInstructions,
  getEffectiveCloudflareIds,
  removeCloudflareDomain,
  syncCloudflareDomain,
} from '../lib/cloudflare.js';
import { ServiceRow } from '../lib/vars.js';
import { resolveEnvId } from './services.js';

function sanitizeVolumeSlug(s: string): string {
  return normalizeName(s).slice(0, 24) || 'data';
}

function enrichDomain(d: any, servicePort?: number | null) {
  return {
    ...d,
    dnsInstructions: buildDnsInstructions(String(d.host || ''), servicePort),
  };
}

async function resolveServicePort(serviceId: string, environmentId?: string): Promise<number | null> {
  const svc = await queryOne<{ port: number | null }>('SELECT port FROM services WHERE id = $1', [serviceId]);
  if (svc?.port && svc.port > 0) return svc.port;
  const dep = environmentId
    ? await queryOne<{ port: number | null }>(
        `SELECT port FROM deployments WHERE service_id = $1 AND environment_id = $2 AND port IS NOT NULL ORDER BY (status = 'active') DESC, created_at DESC LIMIT 1`,
        [serviceId, environmentId]
      )
    : null;
  return dep?.port && dep.port > 0 ? Number(dep.port) : null;
}

function isUnsupportedMediaType(err?: string | null): boolean {
  return Boolean(err && /unsupported media type|\b415\b/i.test(err));
}

export async function volumeRoutes(app: FastifyInstance) {
  // Public-to-authenticated status endpoint (never returns tokens/secrets).
  app.get('/api/cloudflare/status', async () => {
    return getEffectiveCloudflareIds();
  });

  app.post('/api/services/:id/volumes', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    if (!body.mountPath || !String(body.mountPath).startsWith('/')) {
      return reply.code(400).send({ error: 'Mount path must be an absolute path (e.g. /data)' });
    }
    const env = await resolveEnvId(id, body.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });
    const name = sanitizeVolumeSlug(body.name || 'data');
    const dockerName = `railclone-${env.id.slice(0, 8)}-${id.slice(0, 8)}-${name}`;
    await ensureVolume(dockerName);
    const row = await queryOne(
      `INSERT INTO volumes (service_id, environment_id, name, docker_name, mount_path)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [id, env.id, name, dockerName, String(body.mountPath).trim()]
    );
    await recordAudit({
      action: 'volume.create',
      targetType: 'volume',
      targetId: row.id,
      targetName: `${service.name}:${name}`,
      projectId: service.project_id,
      environmentId: env.id,
      detail: { mountPath: row.mount_path },
    });
    return reply.code(201).send(row);
  });

  app.delete('/api/volumes/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = await queryOne('SELECT * FROM volumes WHERE id = $1', [id]);
    if (!existing) return reply.code(404).send({ error: 'Volume not found' });
    const force = (req.query as any)?.force === 'true';
    try {
      await removeVolume(existing.docker_name);
    } catch (err: any) {
      if (err?.statusCode === 409 && !force) {
        return reply.code(409).send({
          error: 'Volume is currently mounted by a container. Stop or redeploy the service before removing it.',
        });
      }
      if (err?.statusCode !== 404 && !force) {
        return reply.code(500).send({ error: err?.message || 'Failed to remove Docker volume' });
      }
    }
    await query('DELETE FROM volumes WHERE id = $1', [id]);
    await recordAudit({
      action: 'volume.delete',
      targetType: 'volume',
      targetId: id,
      targetName: existing.name,
      environmentId: existing.environment_id,
    });
    return { ok: true };
  });

  app.get('/api/services/:id/domains', async (req, reply) => {
    const { id } = req.params as { id: string };
    const env = await resolveEnvId(id, (req.query as any)?.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const rows = await query(
      'SELECT * FROM domains WHERE service_id = $1 AND environment_id = $2 ORDER BY created_at ASC',
      [id, env.id]
    );
    const svcPort = await resolveServicePort(id, env.id);
    return rows.map((r: any) => enrichDomain(r, svcPort));
  });

  app.post('/api/services/:id/domains', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const host = String(body.host || '').trim().toLowerCase();
    if (!isValidHost(host)) return reply.code(400).send({ error: 'Enter a valid hostname, e.g. app.example.com' });
    const env = await resolveEnvId(id, body.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const clash = await queryOne('SELECT 1 FROM domains WHERE host = $1', [host]);
    if (clash) return reply.code(409).send({ error: 'That domain is already bound to another service' });

    let row = await queryOne(
      'INSERT INTO domains (service_id, environment_id, host, is_generated) VALUES ($1, $2, $3, false) RETURNING *',
      [id, env.id, host]
    );

    // Automatically sync Cloudflare Tunnel ingress + proxied CNAME when configured.
    const svcPort = await resolveServicePort(id, env.id);
    let cloudflareSync: any = null;
    let autoRedeploy: { id: string } | null = null;
    const cfStatus = getEffectiveCloudflareIds();
    if (cfStatus.configured && body.skipCloudflare !== true) {
      cloudflareSync = await syncCloudflareDomain(host, { servicePort: svcPort });
      if (!cloudflareSync.ok && isUnsupportedMediaType(cloudflareSync.error)) {
        autoRedeploy = await createDeployment({ serviceId: id, environmentId: env.id }).catch(() => null);
        if (autoRedeploy) {
          await recordAudit({
            action: 'domain.cloudflare_auto_redeploy',
            targetType: 'domain',
            targetId: row.id,
            targetName: host,
            environmentId: env.id,
            detail: { reason: cloudflareSync.error, deploymentId: autoRedeploy.id },
          });
        }
      }
      row = await queryOne(
        `UPDATE domains
            SET cf_synced = $2,
                cf_zone_id = $3,
                cf_record_id = $4,
                cf_sync_error = $5,
                cf_synced_at = CASE WHEN $2 THEN now() ELSE cf_synced_at END
          WHERE id = $1
          RETURNING *`,
        [
          row.id,
          cloudflareSync.ok,
          cloudflareSync.zoneId || null,
          cloudflareSync.recordId || null,
          cloudflareSync.ok ? null : cloudflareSync.error || 'Sync failed',
        ]
      );
    }

    await recordAudit({
      action: 'domain.create',
      targetType: 'domain',
      targetId: row.id,
      targetName: host,
      environmentId: env.id,
      detail: cloudflareSync ? { cfSynced: cloudflareSync.ok, action: cloudflareSync.action, servicePort: svcPort } : null,
    });
    return reply.code(201).send({
      ...enrichDomain(row, svcPort),
      cloudflareSync,
      autoRedeployed: Boolean(autoRedeploy),
      deploymentId: autoRedeploy?.id || null,
    });
  });

  // Manually trigger / retry Cloudflare Tunnel + DNS CNAME auto-sync for a domain.
  app.post('/api/domains/:id/sync-cloudflare', async (req, reply) => {
    const { id } = req.params as { id: string };
    const dom = await queryOne('SELECT * FROM domains WHERE id = $1', [id]);
    if (!dom) return reply.code(404).send({ error: 'Domain not found' });

    const cfStatus = getEffectiveCloudflareIds();
    if (!cfStatus.configured) {
      return reply.code(400).send({
        error: `Cloudflare API auto-sync is not configured. Missing: ${cfStatus.missing.join(', ')}`,
        missing: cfStatus.missing,
      });
    }

    const svcPort = await resolveServicePort(dom.service_id, dom.environment_id);
    const sync = await syncCloudflareDomain(String(dom.host), { servicePort: svcPort });
    const updated = await queryOne(
      `UPDATE domains
          SET cf_synced = $2,
              cf_zone_id = $3,
              cf_record_id = $4,
              cf_sync_error = $5,
              cf_synced_at = CASE WHEN $2 THEN now() ELSE cf_synced_at END
        WHERE id = $1
        RETURNING *`,
      [
        id,
        sync.ok,
        sync.zoneId || null,
        sync.recordId || null,
        sync.ok ? null : sync.error || 'Sync failed',
      ]
    );
    await recordAudit({
      action: 'domain.cloudflare_sync',
      targetType: 'domain',
      targetId: id,
      targetName: dom.host,
      environmentId: dom.environment_id,
      detail: { ok: sync.ok, action: sync.action, servicePort: svcPort, error: sync.error || null },
    });
    if (!sync.ok) {
      let autoRedeploy: { id: string } | null = null;
      if (isUnsupportedMediaType(sync.error)) {
        autoRedeploy = await createDeployment({
          serviceId: dom.service_id,
          environmentId: dom.environment_id,
        }).catch(() => null);
        if (autoRedeploy) {
          await recordAudit({
            action: 'domain.cloudflare_auto_redeploy',
            targetType: 'domain',
            targetId: id,
            targetName: dom.host,
            environmentId: dom.environment_id,
            detail: { reason: sync.error, deploymentId: autoRedeploy.id },
          });
        }
      }
      return reply.code(502).send({
        error: sync.error || 'Cloudflare sync failed',
        sync,
        autoRedeployed: Boolean(autoRedeploy),
        deploymentId: autoRedeploy?.id || null,
      });
    }
    return { ...enrichDomain(updated, svcPort), cloudflareSync: sync };
  });

  app.post('/api/domains/:id/verify', async (req, reply) => {
    const { id } = req.params as { id: string };
    const dom = await queryOne('SELECT * FROM domains WHERE id = $1', [id]);
    if (!dom) return reply.code(404).send({ error: 'Domain not found' });

    const host = String(dom.host);
    let dnsAddresses: string[] = [];
    let dnsOk = false;
    let dnsError: string | null = null;
    try {
      const lookup = await dns.lookup(host, { all: true });
      dnsAddresses = lookup.map((l) => l.address);
      dnsOk = dnsAddresses.length > 0;
    } catch (err: any) {
      dnsError = err?.code || err?.message || 'DNS lookup failed';
    }

    let httpOk = false;
    let httpStatus: number | null = null;
    let protocol: 'https' | 'http' | null = null;
    for (const proto of ['https', 'http'] as const) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3500);
        const port = proto === 'http' && config.publicProxyPort && config.publicProxyPort !== '80' && host.endsWith('.local')
          ? `:${config.publicProxyPort}`
          : '';
        const res = await fetch(`${proto}://${host}${port}/`, {
          method: 'HEAD',
          signal: ctrl.signal,
          redirect: 'manual',
        });
        clearTimeout(timer);
        httpStatus = res.status;
        protocol = proto;
        httpOk = res.status < 500;
        break;
      } catch {
        /* try next protocol */
      }
    }

    const status = httpOk ? 'verified' : dnsOk ? 'dns_ok_unreachable' : 'dns_missing';
    await query(
      `UPDATE domains SET last_verified_at = now(), last_verify_status = $2 WHERE id = $1`,
      [id, status]
    );
    return {
      ok: httpOk || dnsOk,
      status,
      host,
      dns: { ok: dnsOk, addresses: dnsAddresses, error: dnsError },
      http: { ok: httpOk, status: httpStatus, protocol },
      checkedAt: new Date().toISOString(),
    };
  });

  app.delete('/api/domains/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const recreate = (req.query as any)?.recreate === '1';
    const row = await queryOne('DELETE FROM domains WHERE id = $1 RETURNING *', [id]);
    if (!row) return reply.code(404).send({ error: 'Domain not found' });

    // Remove Tunnel ingress rule & matching CNAME from Cloudflare automatically when configured.
    let cloudflareRemoved: any = null;
    if (getEffectiveCloudflareIds().configured && (row.cf_synced || !row.is_generated)) {
      cloudflareRemoved = await removeCloudflareDomain(String(row.host), {
        zoneId: row.cf_zone_id,
        recordId: row.cf_record_id,
      });
    }

    if (recreate && row.is_generated) {
      const svc = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [row.service_id]);
      if (svc?.public_networking) {
        const envRow = await queryOne('SELECT name FROM environments WHERE id = $1', [row.environment_id]);
        const host = defaultDomain(svc.name, envRow?.name || 'production', config.publicBaseDomain);
        const exists = await queryOne('SELECT 1 FROM domains WHERE host = $1', [host]);
        if (!exists) {
          await query(
            'INSERT INTO domains (service_id, environment_id, host, is_generated) VALUES ($1, $2, $3, true) ON CONFLICT DO NOTHING',
            [svc.id, row.environment_id, host]
          );
        }
      }
    }
    await recordAudit({
      action: 'domain.delete',
      targetType: 'domain',
      targetId: id,
      targetName: row.host,
      environmentId: row.environment_id,
      detail: cloudflareRemoved ? { cloudflareRemoved } : null,
    });
    return { ok: true, cloudflareRemoved };
  });
}
