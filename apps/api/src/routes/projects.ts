import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { normalizeName, internalHostname, defaultDomain } from '@railclone/shared';
import { config } from '../config.js';
import { removeServiceContainers, removeVolume, removeNetworkSafely, envNetworkName } from '../lib/docker.js';
import { getEffectiveCloudflareIds, removeCloudflareDomain } from '../lib/cloudflare.js';
import { recordAudit } from '../lib/audit.js';
import { getRawVariables, setVariable, ServiceRow, EnvRow } from '../lib/vars.js';

async function listContainersForEnv(environmentId: string): Promise<Record<string, any>> {
  const deps = await query(
    `SELECT DISTINCT ON (d.service_id) d.*
       FROM deployments d
      WHERE d.environment_id = $1
      ORDER BY d.service_id, d.created_at DESC`,
    [environmentId]
  );
  const map: Record<string, any> = {};
  for (const d of deps) map[d.service_id] = d;
  return map;
}

async function projectCanvas(projectId: string, environmentId?: string) {
  const project = await queryOne('SELECT * FROM projects WHERE id = $1', [projectId]);
  if (!project) return null;
  const environments = await query<EnvRow>(
    'SELECT * FROM environments WHERE project_id = $1 ORDER BY created_at ASC',
    [projectId]
  );
  const environment =
    environments.find((e) => e.id === environmentId) ||
    environments.find((e) => e.is_default) ||
    environments[0];
  if (!environment) return null;

  const services = await query<ServiceRow>(
    'SELECT * FROM services WHERE project_id = $1 ORDER BY created_at ASC',
    [projectId]
  );
  const latest = await listContainersForEnv(environment.id);
  const domains = await query(
    'SELECT id, service_id, host, is_generated, last_verified_at, last_verify_status FROM domains WHERE environment_id = $1 ORDER BY created_at ASC',
    [environment.id]
  );
  const edges = await query(
    'SELECT id, source_service_id, target_service_id FROM edges WHERE environment_id = $1',
    [environment.id]
  );
  const volumes = await query(
    'SELECT id, service_id, name, mount_path FROM volumes WHERE environment_id = $1',
    [environment.id]
  );
  const recentDeployments = await query(
    `SELECT d.id, d.service_id, s.name AS service_name, d.status, d.image_tag, d.commit_message,
            d.error, d.created_at, d.started_at, d.finished_at
       FROM deployments d
       JOIN services s ON s.id = d.service_id
      WHERE d.environment_id = $1
      ORDER BY COALESCE(d.finished_at, d.started_at, d.created_at) DESC
      LIMIT 25`,
    [environment.id]
  );

  return {
    project,
    environments,
    environment,
    baseDomain: config.publicBaseDomain,
    proxyPort: config.publicProxyPort,
    publicHost: config.publicHost,
    services: services.map((s) => {
      const d = latest[s.id];
      const svcDomains = domains.filter((x) => x.service_id === s.id);
      const port =
        s.port && s.port > 0
          ? s.port
          : d?.port && d.port > 0
            ? Number(d.port)
            : null;
      const {
        webhook_secret: ws,
        git_token_enc: gte,
        registry_password_enc: rpe,
        ...safe
      } = s;
      return {
        ...safe,
        hasWebhookSecret: Boolean(ws),
        hasGitToken: Boolean(gte),
        hasRegistryPassword: Boolean(rpe),
        status: d?.status || 'idle',
        latestDeployment: d || null,
        domains: svcDomains,
        port,
        internalUrl: port ? `http://${internalHostname(s.name)}:${port}` : null,
        volumes: volumes.filter((v) => v.service_id === s.id),
      };
    }),
    edges,
    recentDeployments,
  };
}

export async function projectRoutes(app: FastifyInstance) {
  app.get('/api/projects', async () => {
    const projects = await query(
      `SELECT p.*,
              (SELECT count(*)::int FROM services s WHERE s.project_id = p.id) AS service_count,
              (SELECT count(*)::int FROM environments e WHERE e.project_id = p.id) AS environment_count
         FROM projects p ORDER BY p.created_at DESC`
    );
    const envs = await query('SELECT * FROM environments ORDER BY created_at ASC');
    const svcRows = await query<{
      id: string;
      project_id: string;
      name: string;
      source_type: string;
      check_type: string;
      image: string | null;
      pos_x: number;
      pos_y: number;
    }>(
      'SELECT id, project_id, name, source_type, check_type, image, pos_x, pos_y FROM services ORDER BY created_at ASC'
    );
    const latestDeps = await query<{
      service_id: string;
      environment_id: string;
      status: string;
      finished_at: string | null;
      created_at: string;
    }>(
      `SELECT DISTINCT ON (service_id, environment_id)
              service_id, environment_id, status, finished_at, created_at
         FROM deployments
        ORDER BY service_id, environment_id, created_at DESC`
    );
    const depMap = new Map<string, (typeof latestDeps)[0]>();
    for (const d of latestDeps) depMap.set(`${d.environment_id}:${d.service_id}`, d);

    return projects.map((p) => {
      const pEnvs = envs.filter((e) => e.project_id === p.id);
      const def = pEnvs.find((e) => e.is_default) || pEnvs[0];
      const pSvcs = svcRows.filter((s) => s.project_id === p.id);
      const servicesPreview = pSvcs.map((s) => {
        const d = def ? depMap.get(`${def.id}:${s.id}`) : undefined;
        return {
          id: s.id,
          name: s.name,
          source_type: s.source_type,
          check_type: s.check_type,
          image: s.image,
          status: d?.status || 'idle',
        };
      });
      const activeCount = servicesPreview.filter((s) => s.status === 'active').length;
      const failedCount = servicesPreview.filter(
        (s) => s.status === 'failed' || s.status === 'crashed'
      ).length;
      const buildingCount = servicesPreview.filter(
        (s) => s.status === 'building' || s.status === 'deploying' || s.status === 'queued'
      ).length;
      let status = 'idle';
      if (failedCount > 0) status = 'failed';
      else if (buildingCount > 0) status = 'building';
      else if (activeCount > 0) status = 'active';
      else if (pSvcs.length > 0 && servicesPreview.some((s) => s.status === 'stopped')) status = 'stopped';

      return {
        ...p,
        environments: pEnvs,
        defaultEnvironment: def,
        status,
        activeCount,
        failedCount,
        buildingCount,
        servicesPreview,
      };
    });
  });

  app.post('/api/projects', async (req, reply) => {
    const { name } = (req.body || {}) as { name?: string };
    const clean = String(name || '').trim();
    if (!clean) return reply.code(400).send({ error: 'Project name is required' });
    const project = await queryOne('INSERT INTO projects (name) VALUES ($1) RETURNING *', [
      clean.slice(0, 60),
    ]);
    const env = await queryOne(
      "INSERT INTO environments (project_id, name, is_default) VALUES ($1, 'production', true) RETURNING *",
      [project.id]
    );
    await recordAudit({
      action: 'project.create',
      targetType: 'project',
      targetId: project.id,
      targetName: project.name,
      projectId: project.id,
      environmentId: env.id,
    });
    return reply.code(201).send({ ...project, environments: [env], environment: env });
  });

  app.get('/api/projects/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const envId = (req.query as any)?.environmentId as string | undefined;
    const canvas = await projectCanvas(id, envId);
    if (!canvas) return reply.code(404).send({ error: 'Project not found' });
    return canvas;
  });

  app.patch('/api/projects/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { name } = (req.body || {}) as { name?: string };
    if (!name?.trim()) return reply.code(400).send({ error: 'Name is required' });
    const row = await queryOne('UPDATE projects SET name = $2 WHERE id = $1 RETURNING *', [
      id,
      name.trim().slice(0, 60),
    ]);
    if (!row) return reply.code(404).send({ error: 'Project not found' });
    await recordAudit({
      action: 'project.rename',
      targetType: 'project',
      targetId: id,
      targetName: row.name,
      projectId: id,
    });
    return row;
  });

  app.delete('/api/projects/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = await queryOne('SELECT * FROM projects WHERE id = $1', [id]);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const services = await query<ServiceRow>('SELECT * FROM services WHERE project_id = $1', [id]);
    const envs = await query<EnvRow>('SELECT * FROM environments WHERE project_id = $1', [id]);

    // Clean up Cloudflare Tunnel ingress rules & DNS CNAME records before deleting project.
    const cfRemoved: string[] = [];
    if (getEffectiveCloudflareIds().configured) {
      const doms = await query<{
        host: string;
        cf_synced: boolean;
        is_generated: boolean;
        cf_zone_id: string | null;
        cf_record_id: string | null;
      }>(
        `SELECT d.host, d.cf_synced, d.is_generated, d.cf_zone_id, d.cf_record_id
           FROM domains d
           JOIN services s ON s.id = d.service_id
          WHERE s.project_id = $1`,
        [id]
      );
      for (const d of doms) {
        if (!d.cf_synced && d.is_generated) continue;
        const r = await removeCloudflareDomain(d.host, {
          zoneId: d.cf_zone_id,
          recordId: d.cf_record_id,
        }).catch(() => null);
        if (r?.ok) cfRemoved.push(d.host);
      }
    }

    for (const env of envs) {
      for (const svc of services) {
        await removeServiceContainers(svc.id, env.id);
      }
      await removeNetworkSafely(envNetworkName(env.id));
    }
    const vols = await query(
      'SELECT docker_name FROM volumes v JOIN services s ON s.id = v.service_id WHERE s.project_id = $1',
      [id]
    );
    for (const v of vols) await removeVolume(v.docker_name).catch(() => {});
    await query('DELETE FROM projects WHERE id = $1', [id]);
    await recordAudit({
      action: 'project.delete',
      targetType: 'project',
      targetId: id,
      targetName: project.name,
      detail: cfRemoved.length ? { cloudflareDomainsRemoved: cfRemoved } : null,
    });
    return { ok: true, cloudflareDomainsRemoved: cfRemoved };
  });

  app.post('/api/projects/:id/environments', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { name } = (req.body || {}) as { name?: string };
    const clean = normalizeName(name || '');
    if (!name || !clean) return reply.code(400).send({ error: 'Environment name is required' });
    const project = await queryOne('SELECT * FROM projects WHERE id = $1', [id]);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const exists = await queryOne('SELECT 1 FROM environments WHERE project_id = $1 AND name = $2', [
      id,
      clean,
    ]);
    if (exists) return reply.code(409).send({ error: 'Environment already exists' });
    const env = await queryOne(
      'INSERT INTO environments (project_id, name) VALUES ($1, $2) RETURNING *',
      [id, clean]
    );
    // Pre-create generated domains for public services so they are visible on the canvas.
    const services = await query<ServiceRow>('SELECT * FROM services WHERE project_id = $1', [id]);
    for (const svc of services) {
      if (!svc.public_networking) continue;
      let host = defaultDomain(svc.name, clean, config.publicBaseDomain);
      const clash = await queryOne('SELECT 1 FROM domains WHERE host = $1', [host]);
      if (clash) {
        host = `${normalizeName(svc.name)}-${normalizeName(clean)}-${env.id.replace(/-/g, '').slice(0, 4)}.${config.publicBaseDomain}`;
      }
      await query(
        'INSERT INTO domains (service_id, environment_id, host, is_generated) VALUES ($1, $2, $3, true) ON CONFLICT DO NOTHING',
        [svc.id, env.id, host]
      );
    }
    await recordAudit({
      action: 'environment.create',
      targetType: 'environment',
      targetId: env.id,
      targetName: clean,
      projectId: id,
      environmentId: env.id,
    });
    return reply.code(201).send(env);
  });

  // Clone an existing environment (copies edges, shared variables, service variables, and domains).
  app.post('/api/projects/:id/environments/:envId/clone', async (req, reply) => {
    const { id, envId } = req.params as { id: string; envId: string };
    const { name } = (req.body || {}) as { name?: string };
    const clean = normalizeName(name || '');
    if (!name || !clean) return reply.code(400).send({ error: 'New environment name is required' });
    const sourceEnv = await queryOne<EnvRow>(
      'SELECT * FROM environments WHERE id = $1 AND project_id = $2',
      [envId, id]
    );
    if (!sourceEnv) return reply.code(404).send({ error: 'Source environment not found' });
    const exists = await queryOne('SELECT 1 FROM environments WHERE project_id = $1 AND name = $2', [
      id,
      clean,
    ]);
    if (exists) return reply.code(409).send({ error: 'Environment already exists' });

    const env = await queryOne<EnvRow>(
      'INSERT INTO environments (project_id, name) VALUES ($1, $2) RETURNING *',
      [id, clean]
    );
    if (!env) return reply.code(500).send({ error: 'Failed to create environment' });

    // Clone edges
    const edges = await query(
      'SELECT source_service_id, target_service_id FROM edges WHERE environment_id = $1',
      [envId]
    );
    for (const e of edges) {
      await query(
        `INSERT INTO edges (environment_id, source_service_id, target_service_id)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [env.id, e.source_service_id, e.target_service_id]
      );
    }

    // Clone shared & per-service variables (encrypted values stay encrypted)
    const services = await query<ServiceRow>('SELECT * FROM services WHERE project_id = $1', [id]);
    const svcIdByName = new Map(services.map((s) => [s.name, s.id]));
    const { shared, services: svcVars } = await getRawVariables(envId);
    for (const [k, v] of Object.entries(shared)) {
      await setVariable(env.id, null, k, v);
    }
    for (const [svcName, map] of Object.entries(svcVars)) {
      const sid = svcIdByName.get(svcName);
      if (!sid) continue;
      for (const [k, v] of Object.entries(map)) {
        await setVariable(env.id, sid, k, v);
      }
    }

    // Generate public domains for the new environment
    for (const svc of services) {
      if (!svc.public_networking) continue;
      let host = defaultDomain(svc.name, clean, config.publicBaseDomain);
      const clash = await queryOne('SELECT 1 FROM domains WHERE host = $1', [host]);
      if (clash) {
        host = `${normalizeName(svc.name)}-${normalizeName(clean)}-${env.id.replace(/-/g, '').slice(0, 4)}.${config.publicBaseDomain}`;
      }
      await query(
        'INSERT INTO domains (service_id, environment_id, host, is_generated) VALUES ($1, $2, $3, true) ON CONFLICT DO NOTHING',
        [svc.id, env.id, host]
      );
    }

    await recordAudit({
      action: 'environment.clone',
      targetType: 'environment',
      targetId: env.id,
      targetName: clean,
      projectId: id,
      environmentId: env.id,
      detail: { clonedFrom: sourceEnv.name },
    });
    return reply.code(201).send(env);
  });

  // Diff variable keys & deployment statuses between two environments of a project.
  app.get('/api/projects/:id/environments/diff', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { from, to } = (req.query || {}) as { from?: string; to?: string };
    if (!from || !to) return reply.code(400).send({ error: 'from and to environment IDs are required' });
    const [envA, envB] = await Promise.all([
      queryOne<EnvRow>('SELECT * FROM environments WHERE id = $1 AND project_id = $2', [from, id]),
      queryOne<EnvRow>('SELECT * FROM environments WHERE id = $1 AND project_id = $2', [to, id]),
    ]);
    if (!envA || !envB) return reply.code(404).send({ error: 'Environment not found' });

    const [varsA, varsB, services] = await Promise.all([
      getRawVariables(from),
      getRawVariables(to),
      query<ServiceRow>('SELECT * FROM services WHERE project_id = $1 ORDER BY name ASC', [id]),
    ]);

    const diffMap = (a: Record<string, string>, b: Record<string, string>) => {
      const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort();
      const added: string[] = [];
      const removed: string[] = [];
      const changed: string[] = [];
      for (const k of keys) {
        if (!(k in a)) added.push(k);
        else if (!(k in b)) removed.push(k);
        else if (a[k] !== b[k]) changed.push(k);
      }
      return { added, removed, changed, unchangedCount: keys.length - added.length - removed.length - changed.length };
    };

    const shared = diffMap(varsA.shared, varsB.shared);
    const byService = services.map((s) => ({
      serviceId: s.id,
      serviceName: s.name,
      ...diffMap(varsA.services[s.name] || {}, varsB.services[s.name] || {}),
    }));

    return {
      from: { id: envA.id, name: envA.name },
      to: { id: envB.id, name: envB.name },
      shared,
      services: byService,
    };
  });

  app.delete('/api/projects/:id/environments/:envId', async (req, reply) => {
    const { id, envId } = req.params as { id: string; envId: string };
    const env = await queryOne('SELECT * FROM environments WHERE id = $1 AND project_id = $2', [
      envId,
      id,
    ]);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    if (env.is_default) return reply.code(400).send({ error: 'Cannot delete the default environment' });
    const services = await query<ServiceRow>('SELECT * FROM services WHERE project_id = $1', [id]);
    // Clean up Cloudflare Tunnel ingress rules & DNS CNAME records for this environment.
    if (getEffectiveCloudflareIds().configured) {
      const doms = await query<{
        host: string;
        cf_synced: boolean;
        is_generated: boolean;
        cf_zone_id: string | null;
        cf_record_id: string | null;
      }>(
        'SELECT host, cf_synced, is_generated, cf_zone_id, cf_record_id FROM domains WHERE environment_id = $1',
        [envId]
      );
      for (const d of doms) {
        if (!d.cf_synced && d.is_generated) continue;
        await removeCloudflareDomain(d.host, {
          zoneId: d.cf_zone_id,
          recordId: d.cf_record_id,
        }).catch(() => {});
      }
    }
    for (const svc of services) await removeServiceContainers(svc.id, envId);
    const vols = await query('SELECT docker_name FROM volumes WHERE environment_id = $1', [envId]);
    for (const v of vols) await removeVolume(v.docker_name).catch(() => {});
    await removeNetworkSafely(envNetworkName(envId));
    await query('DELETE FROM environments WHERE id = $1', [envId]);
    await recordAudit({
      action: 'environment.delete',
      targetType: 'environment',
      targetId: envId,
      targetName: env.name,
      projectId: id,
    });
    return { ok: true };
  });
}

export { projectCanvas };
