import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { queryOne } from '../db.js';
import { createDeployment } from '../lib/deploy.js';
import { decrypt } from '../lib/crypto.js';
import { ServiceRow, EnvRow } from '../lib/vars.js';

function verifySignature(secret: string, rawBody: string, signature: string | undefined): boolean {
  if (!signature) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false;
  }
}

function repoMatches(service: ServiceRow, fullName: string | undefined, cloneUrl: string | undefined): boolean {
  if (!service.repo_url) return false;
  const url = service.repo_url.toLowerCase().replace(/\.git$/, '');
  if (fullName && url.endsWith(fullName.toLowerCase())) return true;
  if (cloneUrl && url === cloneUrl.toLowerCase().replace(/\.git$/, '')) return true;
  return false;
}

export async function webhookRoutes(app: FastifyInstance) {
  // GitHub push webhook, configured per service: https://<host>/api/webhooks/github/<serviceId>
  app.post('/api/webhooks/github/:serviceId', async (req, reply) => {
    const { serviceId } = req.params as { serviceId: string };
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [serviceId]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });

    const rawBody = (req as any).rawBody ?? JSON.stringify(req.body || {});
    if (service.webhook_secret) {
      let secret = '';
      try {
        secret = decrypt(service.webhook_secret);
      } catch {
        return reply.code(500).send({ error: 'Webhook secret cannot be decrypted' });
      }
      const sig = req.headers['x-hub-signature-256'] as string | undefined;
      if (!verifySignature(secret, rawBody, sig)) {
        return reply.code(401).send({ error: 'Invalid signature' });
      }
    }

    const event = String(req.headers['x-github-event'] || 'push');
    if (event === 'ping') return { ok: true, pong: true };
    if (event !== 'push') return { ok: true, ignored: true, reason: `event ${event} ignored` };

    const payload = (req.body || {}) as any;
    const branch = service.branch || 'main';
    const ref = String(payload.ref || '');
    if (ref !== `refs/heads/${branch}`) {
      return { ok: true, ignored: true, reason: `push to ${ref} does not match branch ${branch}` };
    }
    if (!repoMatches(service, payload.repository?.full_name, payload.repository?.clone_url)) {
      return { ok: true, ignored: true, reason: 'repository does not match this service' };
    }
    if (!service.auto_deploy) {
      return { ok: true, ignored: true, reason: 'auto deploy is disabled for this service' };
    }

    const env =
      (await queryOne<EnvRow>(
        'SELECT * FROM environments WHERE project_id = $1 AND is_default = true',
        [service.project_id]
      )) ||
      (await queryOne<EnvRow>(
        'SELECT * FROM environments WHERE project_id = $1 ORDER BY created_at ASC LIMIT 1',
        [service.project_id]
      ));
    if (!env) return reply.code(404).send({ error: 'Environment not found' });

    const dep = await createDeployment({ serviceId, environmentId: env.id });
    return { ok: true, deployed: true, deploymentId: dep.id, serviceId, environmentId: env.id };
  });
}
