import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';

export async function edgeRoutes(app: FastifyInstance) {
  app.post('/api/projects/:id/edges', async (req, reply) => {
    const { id: projectId } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const { environmentId, sourceServiceId, targetServiceId } = body;
    if (!environmentId || !sourceServiceId || !targetServiceId) {
      return reply.code(400).send({ error: 'environmentId, sourceServiceId and targetServiceId are required' });
    }
    if (sourceServiceId === targetServiceId) {
      return reply.code(400).send({ error: 'A service cannot connect to itself' });
    }
    const env = await queryOne('SELECT 1 FROM environments WHERE id = $1 AND project_id = $2', [environmentId, projectId]);
    if (!env) return reply.code(404).send({ error: 'Environment not found' });
    const both = await query('SELECT id FROM services WHERE project_id = $1 AND id = ANY($2::uuid[])', [
      projectId,
      [sourceServiceId, targetServiceId],
    ]);
    if (both.length !== 2) return reply.code(400).send({ error: 'Both services must belong to this project' });
    const row = await queryOne(
      `INSERT INTO edges (environment_id, source_service_id, target_service_id)
       VALUES ($1,$2,$3) ON CONFLICT (environment_id, source_service_id, target_service_id)
       DO UPDATE SET created_at = edges.created_at RETURNING *`,
      [environmentId, sourceServiceId, targetServiceId]
    );
    return reply.code(201).send(row);
  });

  app.delete('/api/edges/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = await queryOne('DELETE FROM edges WHERE id = $1 RETURNING id', [id]);
    if (!row) return reply.code(404).send({ error: 'Edge not found' });
    return { ok: true };
  });
}
