import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { getRawVariables, setVariable, deleteVariable, ServiceRow, EnvRow, ProjectRow, getDomainsByService, detectPort } from '../lib/vars.js';
import { resolveVariables, parseEnvFile, serializeEnvFile } from '@railclone/shared';
import { detectImagePort } from '../lib/docker.js';
import { resolveEnvId } from './services.js';

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

async function replaceScope(
  environmentId: string,
  serviceId: string | null,
  variables: Record<string, string>
) {
  const keys = Object.keys(variables);
  for (const key of keys) {
    if (!KEY_RE.test(key)) throw new Error(`Invalid variable name: ${key}`);
    if (key.startsWith('RAILWAY_') && serviceId) {
      // Railway reserves the RAILWAY_ prefix for platform variables.
      throw new Error(`${key} uses the reserved RAILWAY_ prefix`);
    }
  }
  const existing = await query(
    serviceId
      ? 'SELECT key FROM variables WHERE environment_id = $1 AND service_id = $2'
      : 'SELECT key FROM variables WHERE environment_id = $1 AND service_id IS NULL',
    serviceId ? [environmentId, serviceId] : [environmentId]
  );
  for (const row of existing) {
    if (!(row.key in variables)) await deleteVariable(environmentId, serviceId, row.key);
  }
  for (const [k, v] of Object.entries(variables)) {
    await setVariable(environmentId, serviceId, k, String(v ?? ''));
  }
}

export async function variableRoutes(app: FastifyInstance) {
  // Per-service variables + resolved view + shared vars.
  app.get('/api/services/:id/variables', async (req, reply) => {
    const { id } = req.params as { id: string };
    const environmentId = (req.query as any)?.environmentId as string | undefined;
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });
    const env = await resolveEnvId(id, environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const project = await queryOne<ProjectRow>('SELECT * FROM projects WHERE id = $1', [service.project_id]);
    const { shared, services: vars } = await getRawVariables(env.id);
    const own = vars[service.name] || {};

    let resolved: Record<string, string> = {};
    let errors: Record<string, string> = {};
    const all = await query<ServiceRow>('SELECT * FROM services WHERE project_id = $1', [service.project_id]);
    const ports = new Map<string, number>();
    for (const s of all) ports.set(s.id, detectPort(s, s.port ? null : await detectImagePort(s.image || '')));
    const domainsByService = await getDomainsByService(env.id);
    const specials: Record<string, Record<string, string>> = {};
    for (const s of all) {
      const d = domainsByService.get(s.id) || [];
      specials[s.name] = {
        PORT: String(ports.get(s.id) || 3000),
        RAILWAY_PRIVATE_DOMAIN: `${s.name}.railway.internal`,
        RAILWAY_PUBLIC_DOMAIN: d[0] || '',
        RAILWAY_ENVIRONMENT_NAME: env.name,
        RAILWAY_PROJECT_NAME: project?.name || '',
        RAILWAY_SERVICE_NAME: s.name,
      };
    }
    try {
      resolved = resolveVariables({ variables: vars, shared, serviceName: service.name, specials, lenient: true });
    } catch (err: any) {
      errors = { _: String(err.message) };
    }
    // Per-key error reporting for the UI.
    for (const key of Object.keys(own)) {
      try {
        const single = resolveVariables({
          variables: { [service.name]: { [key]: own[key] } },
          shared,
          serviceName: service.name,
          specials,
        });
        if (!(key in single) || single[key].includes('${{')) {
          errors[key] = single[key] || 'Unresolved reference';
        }
      } catch (e: any) {
        errors[key] = e.message;
      }
    }
    return {
      environmentId: env.id,
      serviceId: service.id,
      variables: own,
      shared,
      resolved,
      errors,
      specials: specials[service.name] || {},
    };
  });

  app.put('/api/services/:id/variables', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const env = await resolveEnvId(id, body.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    try {
      const variables =
        typeof body.raw === 'string' ? parseEnvFile(body.raw) : (body.variables as Record<string, string>) || {};
      await replaceScope(env.id, id, variables);
      return { ok: true, count: Object.keys(variables).length };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Shared (environment-level) variables.
  app.get('/api/environments/:envId/shared-variables', async (req, reply) => {
    const { envId } = req.params as { envId: string };
    const env = await queryOne<EnvRow>('SELECT * FROM environments WHERE id = $1', [envId]);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const { shared } = await getRawVariables(envId);
    return { environmentId: envId, variables: shared, raw: serializeEnvFile(shared) };
  });

  app.put('/api/environments/:envId/shared-variables', async (req, reply) => {
    const { envId } = req.params as { envId: string };
    const env = await queryOne<EnvRow>('SELECT * FROM environments WHERE id = $1', [envId]);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const body = (req.body || {}) as any;
    try {
      const variables =
        typeof body.raw === 'string' ? parseEnvFile(body.raw) : (body.variables as Record<string, string>) || {};
      await replaceScope(envId, null, variables);
      return { ok: true, count: Object.keys(variables).length };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });
}
