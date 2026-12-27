import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { createDeployment } from '../lib/deploy.js';
import { decrypt, encrypt } from '../lib/crypto.js';
import { recordAudit } from '../lib/audit.js';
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
  const url = service.repo_url.toLowerCase().replace(/\.git$/, '').replace(/\/+$/, '');
  if (fullName) {
    const fn = fullName.toLowerCase().replace(/\/+$/, '');
    if (url === fn || url.endsWith(`/${fn}`) || url.endsWith(`:${fn}`)) return true;
  }
  if (cloneUrl && url === cloneUrl.toLowerCase().replace(/\.git$/, '').replace(/\/+$/, '')) return true;
  return false;
}

async function logDelivery(
  serviceId: string,
  event: string,
  status: string,
  detail: string,
  deliveryId?: string
) {
  try {
    await query(
      `INSERT INTO webhook_deliveries (service_id, event, delivery_id, status, detail)
       VALUES ($1, $2, $3, $4, $5)`,
      [serviceId, event.slice(0, 60), deliveryId || null, status, detail.slice(0, 400)]
    );
  } catch {
    /* best effort */
  }
}

export async function webhookRoutes(app: FastifyInstance) {
  // GitHub push webhook, configured per service: https://<host>/api/webhooks/github/<serviceId>
  app.post('/api/webhooks/github/:serviceId', async (req, reply) => {
    const { serviceId } = req.params as { serviceId: string };
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [serviceId]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });

    const deliveryId = req.headers['x-github-delivery'] as string | undefined;
    const rawEvent = req.headers['x-github-event'];
    if (!rawEvent) {
      await logDelivery(serviceId, 'unknown', 'rejected', 'Missing x-github-event header', deliveryId);
      return reply.code(400).send({ error: 'Missing x-github-event header' });
    }
    const event = String(rawEvent).toLowerCase();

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
        await logDelivery(serviceId, event, 'rejected', 'Invalid HMAC signature', deliveryId);
        return reply.code(401).send({ error: 'Invalid signature' });
      }
    }

    if (event === 'ping') {
      await logDelivery(serviceId, 'ping', 'ok', 'Pong', deliveryId);
      return { ok: true, pong: true };
    }
    if (event !== 'push') {
      await logDelivery(serviceId, event, 'ignored', `Event ${event} ignored`, deliveryId);
      return { ok: true, ignored: true, reason: `event ${event} ignored` };
    }

    const payload = (req.body || {}) as any;
    const branch = service.branch || 'main';
    const ref = String(payload.ref || '');
    if (ref !== `refs/heads/${branch}`) {
      const reason = `push to ${ref} does not match branch ${branch}`;
      await logDelivery(serviceId, 'push', 'ignored', reason, deliveryId);
      return { ok: true, ignored: true, reason };
    }
    if (!repoMatches(service, payload.repository?.full_name, payload.repository?.clone_url)) {
      const reason = 'repository does not match this service';
      await logDelivery(serviceId, 'push', 'ignored', reason, deliveryId);
      return { ok: true, ignored: true, reason };
    }
    if (!service.auto_deploy) {
      const reason = 'auto deploy is disabled for this service';
      await logDelivery(serviceId, 'push', 'ignored', reason, deliveryId);
      return { ok: true, ignored: true, reason };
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
    await logDelivery(serviceId, 'push', 'deployed', `Queued deployment ${dep.id.slice(0, 8)}`, deliveryId);
    return { ok: true, deployed: true, deploymentId: dep.id, serviceId, environmentId: env.id };
  });

  // Generate/rotate a strong HMAC webhook secret and return it once.
  app.post('/api/services/:id/webhook/rotate-secret', async (req, reply) => {
    const { id } = req.params as { id: string };
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });
    const secret = crypto.randomBytes(24).toString('hex');
    await query('UPDATE services SET webhook_secret = $2, updated_at = now() WHERE id = $1', [
      id,
      encrypt(secret),
    ]);
    await recordAudit({
      action: 'service.webhook.rotate_secret',
      targetType: 'service',
      targetId: id,
      targetName: service.name,
      projectId: service.project_id,
    });
    return { ok: true, secret, hasWebhookSecret: true };
  });

  // Trigger a synthetic ping delivery entry to verify webhook setup.
  app.post('/api/services/:id/webhook/test', async (req, reply) => {
    const { id } = req.params as { id: string };
    const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [id]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });
    const deliveryId = `test-${crypto.randomBytes(4).toString('hex')}`;
    await logDelivery(
      id,
      'ping',
      'ok',
      service.webhook_secret ? 'Simulated signed ping OK' : 'Simulated unsigned ping OK (consider setting a secret)',
      deliveryId
    );
    return { ok: true, deliveryId, signed: Boolean(service.webhook_secret) };
  });

  app.get('/api/services/:id/webhook/deliveries', async (req, reply) => {
    const { id } = req.params as { id: string };
    const service = await queryOne('SELECT id FROM services WHERE id = $1', [id]);
    if (!service) return reply.code(404).send({ error: 'Service not found' });
    return query(
      `SELECT id, event, delivery_id, status, detail, created_at
         FROM webhook_deliveries
        WHERE service_id = $1
        ORDER BY created_at DESC LIMIT 20`,
      [id]
    );
  });
}
