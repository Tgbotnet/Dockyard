import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { internalHostname, normalizeName, SERVICE_NAME_RE } from '@railclone/shared';
import { config } from '../config.js';
import { docker, removeVolume, removeServiceContainers } from '../lib/docker.js';
import { reconcileSingleDeployment } from '../lib/reconcile.js';
import { createDeployment, stopService, restartService, rollbackTo } from '../lib/deploy.js';
import { ServiceRow, EnvRow, getRawVariables, setVariable } from '../lib/vars.js';
import {
  buildDnsInstructions,
  getEffectiveCloudflareIds,
  removeCloudflareDomain,
  syncCloudflareDomain,
} from '../lib/cloudflare.js';
import { encrypt } from '../lib/crypto.js';
import { recordAudit } from '../lib/audit.js';
import { computeContainerStats } from '../lib/metrics.js';

export async function uniqueServiceName(projectId: string, wanted: string): Promise<string> {
  const base = normalizeName(wanted);
  let candidate = base;
  let i = 2;
  while (await queryOne('SELECT 1 FROM services WHERE project_id = $1 AND name = $2', [projectId, candidate])) {
    candidate = `${base.slice(0, 26)}-${i++}`;
  }
  return candidate;
}

async function resolveEnvId(serviceId: string, provided?: string): Promise<EnvRow | null> {
  const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [serviceId]);
  if (!service) return null;
  if (provided) {
    const env = await queryOne<EnvRow>('SELECT * FROM environments WHERE id = $1 AND project_id = $2', [
      provided,
      service.project_id,
    ]);
    if (env) return env;
  }
  return (
    (await queryOne<EnvRow>(
      'SELECT * FROM environments WHERE project_id = $1 AND is_default = true',
      [service.project_id]
    )) || null
  );
}

function sanitizeService(service: ServiceRow) {
  const {
    webhook_secret: webhookSecret,
    git_token_enc: gitTokenEnc,
    registry_password_enc: registryPasswordEnc,
    ...safe
  } = service;
  return {
    ...safe,
    hasWebhookSecret: Boolean(webhookSecret),
    hasGitToken: Boolean(gitTokenEnc),
    hasRegistryPassword: Boolean(registryPasswordEnc),
  };
}

const VALID_RESTART = ['unless-stopped', 'always', 'on-failure', 'no'];

export async function serviceRoutes(app: FastifyInstance) {
  // Create a service from an image or a git repo.
  app.post('/api/projects/:id/services', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const project = await queryOne('SELECT * FROM projects WHERE id = $1', [id]);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const sourceType = body.sourceType === 'repo' ? 'repo' : 'image';
    let wantedName = String(body.name || '').trim();
    if (!wantedName) {
      if (sourceType === 'image' && body.image) {
        const img = String(body.image).split('/').pop()?.split(':')[0] || 'service';
        wantedName = img === 'latest' ? 'service' : img;
      } else if (body.repoUrl) {
        wantedName = String(body.repoUrl).split('/').pop()?.replace(/\.git$/, '') || 'app';
      } else wantedName = 'service';
    }
    const name = await uniqueServiceName(id, wantedName);

    if (sourceType === 'image' && !body.image) {
      return reply.code(400).send({ error: 'Image is required for an image service' });
    }
    if (sourceType === 'repo' && !body.repoUrl) {
      return reply.code(400).send({ error: 'Repository URL is required for a repo service' });
    }
    if (body.port !== undefined && body.port !== null && body.port !== '') {
      const p = Number(body.port);
      if (!Number.isInteger(p) || p < 1 || p > 65535) {
        return reply.code(400).send({ error: 'Port must be between 1 and 65535' });
      }
    }
    let cpuLimit: number | null = null;
    if (body.cpuLimit !== undefined && body.cpuLimit !== null && body.cpuLimit !== '') {
      const c = Number(body.cpuLimit);
      if (!Number.isFinite(c) || c <= 0 || c > 64) {
        return reply.code(400).send({ error: 'CPU limit must be between 0.1 and 64' });
      }
      cpuLimit = c;
    }
    let memoryLimit: number | null = null;
    if (body.memoryLimit !== undefined && body.memoryLimit !== null && body.memoryLimit !== '') {
      const m = Math.floor(Number(body.memoryLimit));
      if (!Number.isFinite(m) || m < 16) {
        return reply.code(400).send({ error: 'Memory limit must be at least 16 MB' });
      }
      memoryLimit = m;
    }

    const checkType = ['http', 'tcp', 'none'].includes(body.checkType) ? body.checkType : 'http';
    const restartPolicy = VALID_RESTART.includes(body.restartPolicy) ? body.restartPolicy : 'unless-stopped';

    let posX = Number(body.posX ?? 0) || 0;
    let posY = Number(body.posY ?? 0) || 0;
    // Auto-place in a clean non-overlapping canvas slot when coordinates collide or are omitted.
    const existingPos = await query<{ pos_x: number; pos_y: number }>(
      'SELECT pos_x, pos_y FROM services WHERE project_id = $1',
      [id]
    );
    const collides = (x: number, y: number) =>
      existingPos.some((p) => Math.abs(p.pos_x - x) < 120 && Math.abs(p.pos_y - y) < 80);
    if (existingPos.length > 0 && collides(posX, posY)) {
      for (let i = 0; i < 100; i++) {
        const cx = (i % 3) * 330;
        const cy = Math.floor(i / 3) * 190;
        if (!collides(cx, cy)) {
          posX = cx;
          posY = cy;
          break;
        }
      }
    }

    const svc = await queryOne<ServiceRow>(
      `INSERT INTO services
        (project_id, name, source_type, repo_url, branch, dockerfile_path, image, start_command,
         build_command, port, healthcheck_path, check_type, cpu_limit, memory_limit,
         public_networking, auto_deploy, restart_policy,
         git_username, git_token_enc, registry_server, registry_username, registry_password_enc,
         pos_x, pos_y)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
       RETURNING *`,
      [
        id,
        name,
        sourceType,
        sourceType === 'repo' ? String(body.repoUrl).trim() : null,
        body.branch || 'main',
        body.dockerfilePath || null,
        sourceType === 'image' ? String(body.image).trim() : null,
        body.startCommand || null,
        body.buildCommand || null,
        body.port ? Number(body.port) : null,
        body.healthcheckPath || '/',
        checkType,
        cpuLimit,
        memoryLimit,
        body.publicNetworking === false ? false : true,
        body.autoDeploy === false ? false : true,
        restartPolicy,
        sourceType === 'repo' && body.gitUsername ? String(body.gitUsername).trim() : null,
        sourceType === 'repo' && body.gitToken ? encrypt(String(body.gitToken).trim()) : null,
        sourceType === 'image' && body.registryServer ? String(body.registryServer).trim() : null,
        sourceType === 'image' && body.registryUsername ? String(body.registryUsername).trim() : null,
        sourceType === 'image' && body.registryPassword ? encrypt(String(body.registryPassword)) : null,
        posX,
        posY,
      ]
    );
    if (!svc) return reply.code(500).send({ error: 'Failed to create service' });
    await recordAudit({
      action: 'service.create',
      targetType: 'service',
      targetId: svc.id,
      targetName: svc.name,
      projectId: id,
      detail: { sourceType, image: svc.image, repoUrl: svc.repo_url },
    });
    return reply.code(201).send(sanitizeService(svc));
  });

  app.get('/api/services/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const environmentId = (req.query as any)?.environmentId as string | undefined;
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });
    const env = await resolveEnvId(id, environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const domains = await query(
      'SELECT * FROM domains WHERE service_id = $1 AND environment_id = $2 ORDER BY created_at ASC',
      [id, env.id]
    );
    const volumes = await query(
      'SELECT * FROM volumes WHERE service_id = $1 AND environment_id = $2 ORDER BY created_at ASC',
      [id, env.id]
    );
    const deployments = await query(
      `SELECT * FROM deployments WHERE service_id = $1 AND environment_id = $2
        ORDER BY created_at DESC LIMIT 30`,
      [id, env.id]
    );
    // Verify the active deployment is actually running in Docker so UI never shows stale "Active".
    const activeRow = deployments.find((d: any) => d.status === 'active');
    if (activeRow) {
      const state = await reconcileSingleDeployment(
        {
          id: activeRow.id,
          service_id: activeRow.service_id,
          environment_id: activeRow.environment_id,
          container_id: activeRow.container_id,
          container_name: activeRow.container_name,
          service_name: service.name,
          restart_policy: (service as any).restart_policy || 'unless-stopped',
          docker_id: activeRow.docker_id || null,
        },
        false
      ).catch(() => 'running' as const);
      if (state === 'crashed' || state === 'stopped') {
        activeRow.status = state;
      }
    }
    const active =
      deployments.find((d: any) => d.status === 'active') ||
      deployments.find((d: any) => d.image_tag) ||
      null;
    const internalPort =
      service.port && service.port > 0
        ? service.port
        : active?.port && active.port > 0
          ? Number(active.port)
          : null;
    return {
      ...sanitizeService(service),
      environmentId: env.id,
      domains: domains.map((d: any) => ({
        ...d,
        dnsInstructions: buildDnsInstructions(String(d.host || ''), internalPort),
      })),
      volumes,
      deployments,
      port: internalPort,
      internalUrl: internalPort ? `http://${internalHostname(service.name)}:${internalPort}` : null,
      host: config.publicHost,
      proxyPort: config.publicProxyPort,
      activeDeployment: deployments.find((d: any) => d.status === 'active') || null,
      lastGoodImage: active?.image_tag || null,
    };
  });

  app.patch('/api/services/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });

    const sets: string[] = [];
    const params: any[] = [id];
    const set = (col: string, val: any) => {
      params.push(val);
      sets.push(`${col} = $${params.length}`);
    };

    if (body.name !== undefined) {
      const name = normalizeName(body.name);
      if (!SERVICE_NAME_RE.test(name)) {
        return reply.code(400).send({ error: 'Name must be 1-32 lowercase letters, digits, or hyphens' });
      }
      if (name !== service.name) {
        const clash = await queryOne('SELECT 1 FROM services WHERE project_id = $1 AND name = $2 AND id <> $3', [
          service.project_id,
          name,
          id,
        ]);
        if (clash) return reply.code(409).send({ error: 'Another service already has that name' });
        set('name', name);
      }
    }
    if (body.repoUrl !== undefined) set('repo_url', body.repoUrl || null);
    if (body.branch !== undefined) set('branch', body.branch || 'main');
    if (body.dockerfilePath !== undefined) set('dockerfile_path', body.dockerfilePath || null);
    if (body.image !== undefined) set('image', body.image || null);
    if (body.startCommand !== undefined) set('start_command', body.startCommand || null);
    if (body.buildCommand !== undefined) set('build_command', body.buildCommand || null);
    if (body.port !== undefined) {
      if (body.port === null || body.port === '' || body.port === 0) set('port', null);
      else {
        const p = Number(body.port);
        if (!Number.isInteger(p) || p < 1 || p > 65535) {
          return reply.code(400).send({ error: 'Port must be between 1 and 65535' });
        }
        set('port', p);
      }
    }
    if (body.healthcheckPath !== undefined) set('healthcheck_path', body.healthcheckPath || '/');
    if (body.checkType !== undefined && ['http', 'tcp', 'none'].includes(body.checkType)) {
      set('check_type', body.checkType);
    }
    if (body.restartPolicy !== undefined && VALID_RESTART.includes(body.restartPolicy)) {
      set('restart_policy', body.restartPolicy);
    }
    if (body.cpuLimit !== undefined) {
      if (body.cpuLimit === null || body.cpuLimit === '') set('cpu_limit', null);
      else {
        const c = Number(body.cpuLimit);
        if (!Number.isFinite(c) || c <= 0 || c > 64) {
          return reply.code(400).send({ error: 'CPU limit must be between 0.1 and 64' });
        }
        set('cpu_limit', c);
      }
    }
    if (body.memoryLimit !== undefined) {
      if (body.memoryLimit === null || body.memoryLimit === '') set('memory_limit', null);
      else {
        const m = Math.floor(Number(body.memoryLimit));
        if (!Number.isFinite(m) || m < 16) {
          return reply.code(400).send({ error: 'Memory limit must be at least 16 MB' });
        }
        set('memory_limit', m);
      }
    }
    if (body.publicNetworking !== undefined) set('public_networking', Boolean(body.publicNetworking));
    if (body.autoDeploy !== undefined) set('auto_deploy', Boolean(body.autoDeploy));
    if (body.webhookSecret !== undefined) {
      const secret = body.webhookSecret === null ? '' : String(body.webhookSecret);
      set('webhook_secret', secret ? encrypt(secret) : null);
    }
    if (body.gitUsername !== undefined) {
      set('git_username', body.gitUsername ? String(body.gitUsername).trim() : null);
    }
    if (body.gitToken !== undefined) {
      const tok = body.gitToken === null ? '' : String(body.gitToken).trim();
      set('git_token_enc', tok ? encrypt(tok) : null);
    }
    if (body.registryServer !== undefined) {
      set('registry_server', body.registryServer ? String(body.registryServer).trim() : null);
    }
    if (body.registryUsername !== undefined) {
      set('registry_username', body.registryUsername ? String(body.registryUsername).trim() : null);
    }
    if (body.registryPassword !== undefined) {
      const pwd = body.registryPassword === null ? '' : String(body.registryPassword);
      set('registry_password_enc', pwd ? encrypt(pwd) : null);
    }
    if (body.posX !== undefined) set('pos_x', Number(body.posX) || 0);
    if (body.posY !== undefined) set('pos_y', Number(body.posY) || 0);

    if (sets.length === 0) return sanitizeService(service);
    params.push(new Date());
    sets.push(`updated_at = $${params.length}`);
    const updated = await queryOne<ServiceRow>(
      `UPDATE services SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      params
    );
    // Avoid spamming audit log on drag position updates.
    const isPositionOnly = sets.every((s) => s.startsWith('pos_x') || s.startsWith('pos_y') || s.startsWith('updated_at'));
    if (updated && !isPositionOnly) {
      // Re-sync Cloudflare domains whenever the service port changes.
      if (body.port !== undefined && updated.port !== service.port && updated.port && updated.port > 0 && getEffectiveCloudflareIds().configured) {
        const doms = await query<{ id: string; host: string }>(
          'SELECT id, host FROM domains WHERE service_id = $1 AND (cf_synced = true OR is_generated = false)',
          [id]
        ).catch(() => []);
        for (const d of doms) {
          const sync = await syncCloudflareDomain(d.host, { servicePort: updated.port });
          await query(
            `UPDATE domains
                SET cf_synced = $2,
                    cf_zone_id = COALESCE($3, cf_zone_id),
                    cf_record_id = COALESCE($4, cf_record_id),
                    cf_sync_error = $5,
                    cf_synced_at = CASE WHEN $2 THEN now() ELSE cf_synced_at END
              WHERE id = $1`,
            [d.id, sync.ok, sync.zoneId || null, sync.recordId || null, sync.ok ? null : sync.error || 'Sync failed']
          ).catch(() => {});
        }
      }
      await recordAudit({
        action: 'service.update',
        targetType: 'service',
        targetId: id,
        targetName: updated.name,
        projectId: updated.project_id,
      });
    }
    return updated ? sanitizeService(updated) : updated;
  });

  app.post('/api/services/:id/clone', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as { environmentId?: string; name?: string };
    const source = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    if (!source) return reply.code(404).send({ error: 'Service not found' });
    const env = await resolveEnvId(id, body.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const name = await uniqueServiceName(source.project_id, body.name || `${source.name}-copy`);
    const cloned = await queryOne<ServiceRow>(
      `INSERT INTO services
        (project_id, name, source_type, repo_url, branch, dockerfile_path, image, start_command,
         build_command, port, healthcheck_path, check_type, cpu_limit, memory_limit,
         public_networking, auto_deploy, restart_policy,
         git_username, git_token_enc, registry_server, registry_username, registry_password_enc,
         pos_x, pos_y)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
       RETURNING *`,
      [
        source.project_id,
        name,
        source.source_type,
        source.repo_url,
        source.branch,
        source.dockerfile_path,
        source.image,
        source.start_command,
        source.build_command,
        source.port,
        source.healthcheck_path,
        source.check_type,
        source.cpu_limit,
        source.memory_limit,
        source.public_networking,
        source.auto_deploy,
        (source as any).restart_policy || 'unless-stopped',
        source.git_username,
        source.git_token_enc,
        source.registry_server,
        source.registry_username,
        source.registry_password_enc,
        source.pos_x + 40,
        source.pos_y + 40,
      ]
    );
    if (!cloned) return reply.code(500).send({ error: 'Failed to clone service' });
    const { services: vars } = await getRawVariables(env.id);
    const own = vars[source.name] || {};
    for (const [k, v] of Object.entries(own)) {
      await setVariable(env.id, cloned.id, k, v);
    }
    await recordAudit({
      action: 'service.clone',
      targetType: 'service',
      targetId: cloned.id,
      targetName: cloned.name,
      projectId: source.project_id,
      environmentId: env.id,
      detail: { clonedFrom: source.name },
    });
    return reply.code(201).send(sanitizeService(cloned));
  });

  app.delete('/api/services/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });

    // Remove Cloudflare Tunnel routes & DNS CNAME records BEFORE DB cascade deletes domain rows.
    const cfRemoved: string[] = [];
    if (getEffectiveCloudflareIds().configured) {
      const doms = await query<{
        host: string;
        cf_synced: boolean;
        is_generated: boolean;
        cf_zone_id: string | null;
        cf_record_id: string | null;
      }>('SELECT host, cf_synced, is_generated, cf_zone_id, cf_record_id FROM domains WHERE service_id = $1', [id]);
      for (const d of doms) {
        if (!d.cf_synced && d.is_generated) continue;
        const r = await removeCloudflareDomain(d.host, {
          zoneId: d.cf_zone_id,
          recordId: d.cf_record_id,
        }).catch(() => null);
        if (r?.ok) cfRemoved.push(d.host);
      }
    }

    const envs = await query('SELECT id FROM environments WHERE project_id = $1', [service.project_id]);
    for (const e of envs) await removeServiceContainers(id, e.id);
    const vols = await query('SELECT docker_name FROM volumes WHERE service_id = $1', [id]);
    for (const v of vols) await removeVolume(v.docker_name).catch(() => {});
    await query('DELETE FROM services WHERE id = $1', [id]);
    await recordAudit({
      action: 'service.delete',
      targetType: 'service',
      targetId: id,
      targetName: service.name,
      projectId: service.project_id,
      detail: cfRemoved.length ? { cloudflareDomainsRemoved: cfRemoved } : null,
    });
    return { ok: true, cloudflareDomainsRemoved: cfRemoved };
  });

  app.post('/api/services/:id/deploy', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });
    const env = await resolveEnvId(id, body.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    if (service.source_type === 'repo' && !service.repo_url) {
      return reply.code(400).send({ error: 'Set a repository URL first' });
    }
    if (service.source_type === 'image' && !service.image) {
      return reply.code(400).send({ error: 'Set an image first' });
    }
    const dep = await createDeployment({ serviceId: id, environmentId: env.id });
    await recordAudit({
      action: 'deployment.create',
      targetType: 'service',
      targetId: id,
      targetName: service.name,
      projectId: service.project_id,
      environmentId: env.id,
      detail: { deploymentId: dep.id },
    });
    return reply.code(202).send(dep);
  });

  app.post('/api/services/:id/redeploy', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });
    if (service.source_type === 'repo' && !service.repo_url) {
      return reply.code(400).send({ error: 'Set a repository URL first' });
    }
    if (service.source_type === 'image' && !service.image) {
      return reply.code(400).send({ error: 'Set an image first' });
    }
    const env = await resolveEnvId(id, body.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const dep = await createDeployment({ serviceId: id, environmentId: env.id });
    await recordAudit({
      action: 'deployment.redeploy',
      targetType: 'service',
      targetId: id,
      targetName: service.name,
      projectId: service.project_id,
      environmentId: env.id,
      detail: { deploymentId: dep.id },
    });
    return reply.code(202).send(dep);
  });

  app.post('/api/services/:id/stop', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    const env = await resolveEnvId(id, body.environmentId);
    if (!env || !service) return reply.code(404).send({ error: 'Environment or service not found' });
    const stopped = await stopService(id, env.id);
    await recordAudit({
      action: 'service.stop',
      targetType: 'service',
      targetId: id,
      targetName: service.name,
      projectId: service.project_id,
      environmentId: env.id,
    });
    return { ok: true, stopped };
  });

  app.post('/api/services/:id/restart', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    const env = await resolveEnvId(id, body.environmentId);
    if (!env || !service) return reply.code(404).send({ error: 'Environment or service not found' });
    const result = await restartService(id, env.id);
    if (result === 'none') return reply.code(409).send({ error: 'Nothing to restart — deploy the service first' });
    await recordAudit({
      action: 'service.restart',
      targetType: 'service',
      targetId: id,
      targetName: service.name,
      projectId: service.project_id,
      environmentId: env.id,
      detail: { result },
    });
    return { ok: true, result };
  });

  app.post('/api/services/:id/rollback', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { deploymentId } = (req.body || {}) as any;
    if (!deploymentId) return reply.code(400).send({ error: 'deploymentId is required' });
    const target = await queryOne('SELECT * FROM deployments WHERE id = $1 AND service_id = $2', [
      deploymentId,
      id,
    ]);
    if (!target) return reply.code(404).send({ error: 'Deployment not found' });
    try {
      const dep = await rollbackTo(deploymentId);
      await recordAudit({
        action: 'deployment.rollback',
        targetType: 'service',
        targetId: id,
        environmentId: target.environment_id,
        detail: { targetDeploymentId: deploymentId, newDeploymentId: dep.id },
      });
      return reply.code(202).send(dep);
    } catch (err: any) {
      return reply.code(400).send({ error: err?.message || 'Rollback failed' });
    }
  });

  app.get('/api/services/:id/deployments', async (req, reply) => {
    const { id } = req.params as { id: string };
    const environmentId = (req.query as any)?.environmentId as string | undefined;
    const env = await resolveEnvId(id, environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    return query(
      `SELECT * FROM deployments WHERE service_id = $1 AND environment_id = $2
        ORDER BY created_at DESC LIMIT 50`,
      [id, env.id]
    );
  });

  // Download runtime logs as plain text
  app.get('/api/services/:id/logs', async (req, reply) => {
    const { id } = req.params as { id: string };
    const environmentId = (req.query as any)?.environmentId as string | undefined;
    const tail = Math.min(5000, Math.max(50, Number((req.query as any)?.tail || 1000)));
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    const env = await resolveEnvId(id, environmentId);
    if (!env || !service) return reply.code(404).send({ error: 'Service or environment not found' });
    const active = await queryOne(
      `SELECT * FROM deployments
        WHERE service_id = $1 AND environment_id = $2 AND status = 'active'
        ORDER BY created_at DESC LIMIT 1`,
      [id, env.id]
    );
    if (!active?.container_id) return reply.code(404).send({ error: 'No running container' });
    const c = docker.getContainer(active.container_id);
    let info: any;
    try {
      info = await c.inspect();
    } catch (err: any) {
      if (err?.statusCode === 404) {
        await reconcileSingleDeployment(
          {
            id: active.id,
            service_id: active.service_id,
            environment_id: active.environment_id,
            container_id: active.container_id,
            container_name: active.container_name,
            service_name: service.name,
            restart_policy: (service as any).restart_policy || 'unless-stopped',
            docker_id: active.docker_id || null,
          },
          false
        );
        return reply.code(409).send({ error: 'Container is not running (removed or lost after restart)' });
      }
      throw err;
    }
    if (!info?.State?.Running) {
      await reconcileSingleDeployment(
        {
          id: active.id,
          service_id: active.service_id,
          environment_id: active.environment_id,
          container_id: active.container_id,
          container_name: active.container_name,
          service_name: service.name,
          restart_policy: (service as any).restart_policy || 'unless-stopped',
          docker_id: active.docker_id || null,
        },
        false
      );
      return reply.code(409).send({ error: `Container is not running (state: ${info?.State?.Status || 'exited'})` });
    }
    const buf = (await c.logs({ stdout: true, stderr: true, tail, timestamps: true } as any)) as unknown as Buffer;
    let text = '';
    if (info.Config?.Tty || !Buffer.isBuffer(buf)) {
      text = String(buf);
    } else {
      let off = 0;
      const parts: string[] = [];
      while (off + 8 <= buf.length) {
        const size = buf.readUInt32BE(off + 4);
        if (off + 8 + size > buf.length) break;
        parts.push(buf.subarray(off + 8, off + 8 + size).toString('utf8'));
        off += 8 + size;
      }
      text = parts.length > 0 ? parts.join('') : buf.toString('utf8');
    }
    reply
      .header('content-type', 'text/plain; charset=utf-8')
      .header('content-disposition', `attachment; filename="${service.name}-runtime.log"`);
    return text;
  });

  app.get('/api/services/:id/metrics', async (req, reply) => {
    const { id } = req.params as { id: string };
    const environmentId = (req.query as any)?.environmentId as string | undefined;
    const env = await resolveEnvId(id, environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const active = await queryOne(
      `SELECT * FROM deployments WHERE service_id = $1 AND environment_id = $2 AND status = 'active'
        ORDER BY created_at DESC LIMIT 1`,
      [id, env.id]
    );
    if (!active?.container_id) {
      return { running: false, cpu: 0, memUsed: 0, memLimit: 0, netRx: 0, netTx: 0, ts: Date.now() };
    }
    try {
      const container = docker.getContainer(active.container_id);
      const stats: any = await container.stats({ stream: false } as any);
      const info = await container.inspect();
      const s = computeContainerStats(stats);
      return {
        running: info.State.Running,
        status: info.State.Status,
        restarts: info.RestartCount,
        cpu: s.cpuPercent,
        memUsed: s.memoryBytes,
        memLimit: s.memoryLimit,
        netRx: s.netRx,
        netTx: s.netTx,
        ts: Date.now(),
      };
    } catch {
      return { running: false, cpu: 0, memUsed: 0, memLimit: 0, netRx: 0, netTx: 0, ts: Date.now() };
    }
  });

  app.get('/api/services/:id/metrics/history', async (req, reply) => {
    const { id } = req.params as { id: string };
    const environmentId = (req.query as any)?.environmentId as string | undefined;
    const range = String((req.query as any)?.range || '1h');
    const interval =
      range === '15m'
        ? '15 minutes'
        : range === '6h'
          ? '6 hours'
          : range === '24h'
            ? '24 hours'
            : '1 hour';
    const env = await resolveEnvId(id, environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const rows = await query(
      `SELECT cpu_percent, memory_bytes, memory_limit, net_rx, net_tx, created_at
         FROM metrics_samples
        WHERE service_id = $1 AND environment_id = $2
          AND created_at >= now() - $3::interval
        ORDER BY created_at ASC
        LIMIT 300`,
      [id, env.id, interval]
    );
    return rows.map((r) => ({
      ts: new Date(r.created_at).getTime(),
      cpu: Number(r.cpu_percent || 0),
      memUsed: Number(r.memory_bytes || 0),
      memLimit: Number(r.memory_limit || 0),
      netRx: Number(r.net_rx || 0),
      netTx: Number(r.net_tx || 0),
    }));
  });
}

export { resolveEnvId };
