import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { normalizeName, internalHostname, defaultDomain } from '@railclone/shared';
import { config } from '../config.js';
import { removeServiceContainers, removeVolume } from '../lib/docker.js';
import { ServiceRow, EnvRow } from '../lib/vars.js';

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
    'SELECT id, service_id, host, is_generated FROM domains WHERE environment_id = $1 ORDER BY created_at ASC',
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
      const port = s.port || 3000;
      return {
        ...s,
        status: d?.status || 'idle',
        latestDeployment: d || null,
        domains: svcDomains,
        port,
        internalUrl: `http://${internalHostname(s.name)}:${port}`,
        volumes: volumes.filter((v) => v.service_id === s.id),
      };
    }),
    edges,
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
    const active = await query(
      `SELECT DISTINCT ON (environment_id) environment_id, status FROM deployments
        ORDER BY environment_id, created_at DESC`
    );
    const statusByEnv: Record<string, string> = {};
    for (const a of active) statusByEnv[a.environment_id] = a.status;
    return projects.map((p) => {
      const pEnvs = envs.filter((e) => e.project_id === p.id);
      const def = pEnvs.find((e) => e.is_default) || pEnvs[0];
      return {
        ...p,
        environments: pEnvs,
        defaultEnvironment: def,
        status: def ? statusByEnv[def.id] || 'idle' : 'idle',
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
    return row;
  });

  app.delete('/api/projects/:id', async (req) => {
    const { id } = req.params as { id: string };
    const services = await query<ServiceRow>('SELECT * FROM services WHERE project_id = $1', [id]);
    const envs = await query<EnvRow>('SELECT * FROM environments WHERE project_id = $1', [id]);
    for (const env of envs) {
      for (const svc of services) {
        await removeServiceContainers(svc.id, env.id);
      }
    }
    const vols = await query('SELECT docker_name FROM volumes v JOIN services s ON s.id = v.service_id WHERE s.project_id = $1', [id]);
    for (const v of vols) await removeVolume(v.docker_name);
    await query('DELETE FROM projects WHERE id = $1', [id]);
    return { ok: true };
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
      if (clash) host = `${normalizeName(svc.name)}-${normalizeName(clean)}-${env.id.replace(/-/g, '').slice(0, 4)}.${config.publicBaseDomain}`;
      await query(
        'INSERT INTO domains (service_id, environment_id, host, is_generated) VALUES ($1, $2, $3, true) ON CONFLICT DO NOTHING',
        [svc.id, env.id, host]
      );
    }
    return reply.code(201).send(env);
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
    for (const svc of services) await removeServiceContainers(svc.id, envId);
    const vols = await query('SELECT docker_name FROM volumes WHERE environment_id = $1', [envId]);
    for (const v of vols) await removeVolume(v.docker_name);
    await query('DELETE FROM environments WHERE id = $1', [envId]);
    return { ok: true };
  });
}

export { projectCanvas };
