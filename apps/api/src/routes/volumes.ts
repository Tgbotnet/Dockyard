import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { isValidHost, normalizeName, defaultDomain } from '@railclone/shared';
import { ensureVolume, removeVolume } from '../lib/docker.js';
import { config } from '../config.js';
import { ServiceRow } from '../lib/vars.js';
import { resolveEnvId } from './services.js';

function sanitizeVolumeSlug(s: string): string {
  return normalizeName(s).slice(0, 24) || 'data';
}

export async function volumeRoutes(app: FastifyInstance) {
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
      [id, env.id, name, dockerName, String(body.mountPath)]
    );
    return reply.code(201).send(row);
  });

  app.delete('/api/volumes/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = await queryOne('DELETE FROM volumes WHERE id = $1 RETURNING *', [id]);
    if (!row) return reply.code(404).send({ error: 'Volume not found' });
    await removeVolume(row.docker_name);
    return { ok: true };
  });

  app.get('/api/services/:id/domains', async (req, reply) => {
    const { id } = req.params as { id: string };
    const env = await resolveEnvId(id, (req.query as any)?.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    return query('SELECT * FROM domains WHERE service_id = $1 AND environment_id = $2 ORDER BY created_at ASC', [
      id,
      env.id,
    ]);
  });

  app.post('/api/services/:id/domains', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const host = String(body.host || '').trim().toLowerCase();
    if (!isValidHost(host)) return reply.code(400).send({ error: 'Enter a valid hostname, e.g. app.example.com' });
    const env = await resolveEnvId(id, body.environmentId);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const clash = await queryOne('SELECT 1 FROM domains WHERE host = $1', [host]);
    if (clash) return reply.code(409).send({ error: 'That domain is already bound in this environment' });
    const row = await queryOne(
      'INSERT INTO domains (service_id, environment_id, host, is_generated) VALUES ($1, $2, $3, false) RETURNING *',
      [id, env.id, host]
    );
    return reply.code(201).send(row);
  });

  app.delete('/api/domains/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = await queryOne('DELETE FROM domains WHERE id = $1 RETURNING *', [id]);
    if (!row) return reply.code(404).send({ error: 'Domain not found' });
    if (row.is_generated) {
      // Regenerate only when it was the last generated domain of a public service.
      const svc = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [row.service_id]);
      if (svc?.public_networking) {
        const host = defaultDomain(svc.name, (await queryOne('SELECT name FROM environments WHERE id = $1', [row.environment_id]))?.name || 'production', config.publicBaseDomain);
        const exists = await queryOne('SELECT 1 FROM domains WHERE environment_id = $1 AND host = $2', [row.environment_id, host]);
        if (!exists) {
          await query(
            'INSERT INTO domains (service_id, environment_id, host, is_generated) VALUES ($1, $2, $3, true) ON CONFLICT DO NOTHING',
            [svc.id, row.environment_id, host]
          );
        }
      }
    }
    return { ok: true };
  });
}
