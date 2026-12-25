import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { internalHostname, normalizeName, SERVICE_NAME_RE } from '@railclone/shared';
import { config } from '../config.js';
import { docker } from '../lib/docker.js';
import { removeVolume } from '../lib/docker.js';
import { removeServiceContainers } from '../lib/docker.js';
import { createDeployment, stopService, restartService, rollbackTo } from '../lib/deploy.js';
import { ServiceRow, EnvRow } from '../lib/vars.js';
import { encrypt } from '../lib/crypto.js';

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
      "SELECT * FROM environments WHERE project_id = $1 AND is_default = true",
      [service.project_id]
    )) || null
  );
}

function cpuStats(s: any): { cpu: number; memUsed: number; memLimit: number; netRx: number; netTx: number } {
  const cpuDelta = (s.cpu_stats?.cpu_usage?.total_usage || 0) - (s.precpu_stats?.cpu_usage?.total_usage || 0);
  const systemDelta = (s.cpu_stats?.system_cpu_usage || 0) - (s.precpu_stats?.system_cpu_usage || 0);
  const onlineCpus = s.cpu_stats?.online_cpus || s.cpu_stats?.cpu_usage?.percpu_usage?.length || 1;
  const cpu = systemDelta > 0 && cpuDelta > 0 ? (cpuDelta / systemDelta) * onlineCpus * 100 : 0;
  let netRx = 0;
  let netTx = 0;
  for (const iface of Object.values(s.networks || {}) as any[]) {
    netRx += iface?.rx_bytes || 0;
    netTx += iface?.tx_bytes || 0;
  }
  return {
    cpu: Math.round(cpu * 100) / 100,
    memUsed: s.memory_stats?.usage || 0,
    memLimit: s.memory_stats?.limit || 0,
    netRx,
    netTx,
  };
}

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

    const isTcp = body.checkType === 'tcp';
    const svc = await queryOne<ServiceRow>(
      `INSERT INTO services
        (project_id, name, source_type, repo_url, branch, dockerfile_path, image, start_command,
         build_command, port, healthcheck_path, check_type, cpu_limit, memory_limit,
         public_networking, auto_deploy, pos_x, pos_y)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       RETURNING *`,
      [
        id,
        name,
        sourceType,
        sourceType === 'repo' ? String(body.repoUrl) : null,
        body.branch || 'main',
        body.dockerfilePath || null,
        sourceType === 'image' ? String(body.image) : null,
        body.startCommand || null,
        body.buildCommand || null,
        body.port ? Number(body.port) : null,
        body.healthcheckPath || '/',
        isTcp ? 'tcp' : 'http',
        body.cpuLimit ? Number(body.cpuLimit) : null,
        body.memoryLimit ? Number(body.memoryLimit) : null,
        body.publicNetworking === false ? false : true,
        body.autoDeploy === false ? false : true,
        Number(body.posX ?? 0) || 0,
        Number(body.posY ?? 0) || 0,
      ]
    );
    return reply.code(201).send(svc);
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
        ORDER BY created_at DESC LIMIT 25`,
      [id, env.id]
    );
    const active =
      deployments.find((d: any) => d.status === 'active') ||
      deployments.find((d: any) => d.image_tag) ||
      null;
    const internalPort = service.port || 3000;
    const { webhook_secret: webhookSecret, ...safeService } = service;
    return {
      ...safeService,
      hasWebhookSecret: Boolean(webhookSecret),
      environmentId: env.id,
      domains,
      volumes,
      deployments,
      port: internalPort,
      internalUrl: `http://${internalHostname(service.name)}:${internalPort}`,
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
    if (body.buildCommand !== undefined) set('build_command', body.build_command || null);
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
    if (body.cpuLimit !== undefined) {
      set('cpu_limit', body.cpuLimit === null || body.cpuLimit === '' ? null : Number(body.cpuLimit));
    }
    if (body.memoryLimit !== undefined) {
      set(
        'memory_limit',
        body.memoryLimit === null || body.memoryLimit === '' ? null : Math.max(16, Math.floor(Number(body.memoryLimit)))
      );
    }
    if (body.publicNetworking !== undefined) set('public_networking', Boolean(body.publicNetworking));
    if (body.autoDeploy !== undefined) set('auto_deploy', Boolean(body.autoDeploy));
    if (body.webhookSecret !== undefined) {
      const secret = body.webhookSecret === null ? '' : String(body.webhookSecret);
      set('webhook_secret', secret ? encrypt(secret) : null);
    }
    if (body.posX !== undefined) set('pos_x', Number(body.posX) || 0);
    if (body.posY !== undefined) set('pos_y', Number(body.posY) || 0);

    if (sets.length === 0) return service;
    params.push(new Date());
    sets.push(`updated_at = $${params.length}`);
    const updated = await queryOne<ServiceRow>(
      `UPDATE services SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      params
    );
    if (updated) {
      const { webhook_secret: webhookSecret, ...safe } = updated;
      return { ...safe, hasWebhookSecret: Boolean(webhookSecret) };
    }
    return updated;
  });

  app.delete('/api/services/:id', async (req) => {
    const { id } = req.params as { id: string };
    const envs = await query('SELECT e.id FROM environments e JOIN services s ON s.project_id = e.project_id WHERE s.id = $1', [id]);
    for (const e of envs) await removeServiceContainers(id, e.id);
    const vols = await query('SELECT docker_name FROM volumes WHERE service_id = $1', [id]);
    for (const v of vols) await removeVolume(v.docker_name);
    await query('DELETE FROM services WHERE id = $1', [id]);
    return { ok: true };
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
    return reply.code(202).send(dep);
  });

  app.post('/api/services/:id/redeploy', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });
    const env = await resolveEnvId(id, body.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const dep = await createDeployment({ serviceId: id, environmentId: env.id });
    return reply.code(202).send(dep);
  });

  app.post('/api/services/:id/stop', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const env = await resolveEnvId(id, body.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const stopped = await stopService(id, env.id);
    return { ok: true, stopped };
  });

  app.post('/api/services/:id/restart', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const env = await resolveEnvId(id, body.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const result = await restartService(id, env.id);
    if (result === 'none') return reply.code(409).send({ error: 'Nothing to restart — deploy the service first' });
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
    const dep = await rollbackTo(deploymentId);
    return reply.code(202).send(dep);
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
      return {
        running: info.State.Running,
        status: info.State.Status,
        restarts: info.RestartCount,
        ...cpuStats(stats),
        ts: Date.now(),
      };
    } catch {
      return { running: false, cpu: 0, memUsed: 0, memLimit: 0, netRx: 0, netTx: 0, ts: Date.now() };
    }
  });
}

export { resolveEnvId };
