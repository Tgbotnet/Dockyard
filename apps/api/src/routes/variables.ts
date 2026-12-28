import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import {
  getRawVariables,
  setVariable,
  deleteVariable,
  ServiceRow,
  EnvRow,
  ProjectRow,
  getDomainsByService,
  detectPort,
} from '../lib/vars.js';
import { resolveVariables, parseEnvFile, serializeEnvFile } from '@railclone/shared';
import { detectImagePort } from '../lib/docker.js';
import { recordAudit } from '../lib/audit.js';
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
  // Per-service variables + resolved view + shared vars + reference targets.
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
    const errors: Record<string, string> = {};
    const all = await query<ServiceRow>('SELECT * FROM services WHERE project_id = $1 ORDER BY name ASC', [
      service.project_id,
    ]);
    const ports = new Map<string, number | null>();
    for (const s of all) {
      ports.set(s.id, detectPort(s, s.port ? null : await detectImagePort(s.image || '')));
    }
    const domainsByService = await getDomainsByService(env.id);
    const specials: Record<string, Record<string, string>> = {};
    for (const s of all) {
      const d = domainsByService.get(s.id) || [];
      const sp: Record<string, string> = {
        RAILWAY_PRIVATE_DOMAIN: `${s.name}.railway.internal`,
        RAILWAY_PUBLIC_DOMAIN: d[0] || '',
        RAILWAY_ENVIRONMENT: env.name,
        RAILWAY_ENVIRONMENT_NAME: env.name,
        RAILWAY_PROJECT_NAME: project?.name || '',
        RAILWAY_SERVICE_NAME: s.name,
      };
      const svcPort = ports.get(s.id);
      if (svcPort && svcPort > 0) sp.PORT = String(svcPort);
      specials[s.name] = sp;
    }
    try {
      resolved = resolveVariables({ variables: vars, shared, serviceName: service.name, specials, lenient: true });
    } catch (err: any) {
      errors._ = String(err.message);
    }
    // Evaluate each key with sibling keys visible so self-service references (B=${{A}}) pass.
    for (const key of Object.keys(own)) {
      try {
        const res = resolveVariables({
          variables: { ...vars, [service.name]: own },
          shared,
          serviceName: service.name,
          specials,
          lenient: true,
        });
        if (typeof res[key] === 'string' && res[key].includes('${{')) {
          errors[key] = `Unresolved reference in ${res[key]}`;
        }
      } catch (e: any) {
        errors[key] = e.message;
      }
    }

    // Build autocomplete suggestions for ${{...}} references.
    const suggestions: string[] = [];
    for (const k of Object.keys(shared).sort()) suggestions.push(`shared.${k}`);
    for (const s of all) {
      for (const k of Object.keys(vars[s.name] || {}).sort()) {
        suggestions.push(s.id === service.id ? k : `${s.name}.${k}`);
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
      suggestions: suggestions.slice(0, 200),
    };
  });

  app.put('/api/services/:id/variables', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    const env = await resolveEnvId(id, body.environmentId);
    if (!env || !service) return reply.code(404).send({ error: 'Environment or service not found' });
    try {
      const variables =
        typeof body.raw === 'string' ? parseEnvFile(body.raw) : (body.variables as Record<string, string>) || {};
      await replaceScope(env.id, id, variables);
      await recordAudit({
        action: 'variables.update',
        targetType: 'service',
        targetId: id,
        targetName: service.name,
        projectId: service.project_id,
        environmentId: env.id,
        detail: { count: Object.keys(variables).length },
      });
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
      await recordAudit({
        action: 'shared_variables.update',
        targetType: 'environment',
        targetId: envId,
        targetName: env.name,
        projectId: env.project_id,
        environmentId: envId,
        detail: { count: Object.keys(variables).length },
      });
      return { ok: true, count: Object.keys(variables).length };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Dependency graph of ${{...}} references in an environment.
  app.get('/api/environments/:envId/variable-graph', async (req, reply) => {
    const { envId } = req.params as { envId: string };
    const env = await queryOne<EnvRow>('SELECT * FROM environments WHERE id = $1', [envId]);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const { shared, services: vars } = await getRawVariables(envId);
    const refRe = /\$\{\{([^}]+)\}\}/g;
    const usageByShared: Record<string, string[]> = {};
    for (const k of Object.keys(shared)) usageByShared[k] = [];
    const edges: Array<{ from: string; to: string; key: string; ref: string }> = [];
    for (const [svcName, map] of Object.entries(vars)) {
      for (const [key, val] of Object.entries(map)) {
        let m: RegExpExecArray | null;
        while ((m = refRe.exec(val)) !== null) {
          const ref = m[1].trim();
          const [target, varName] = ref.includes('.') ? ref.split('.', 2) : [svcName, ref];
          if (target === 'shared' && varName) {
            (usageByShared[varName] ||= []).push(`${svcName}.${key}`);
          }
          edges.push({ from: svcName, to: target, key, ref });
        }
      }
    }
    return { environmentId: envId, sharedUsage: usageByShared, references: edges };
  });
}
