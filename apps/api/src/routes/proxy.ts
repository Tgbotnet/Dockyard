import type { FastifyInstance } from 'fastify';
import { recordAudit } from '../lib/audit.js';
import { syncSelectiveProxyNetworks } from '../lib/docker.js';
import {
  getSelectiveProxyStatus,
  loadSelectiveProxySettings,
  redactProxyUrl,
  resetSelectiveProxyStats,
  saveSelectiveProxySettings,
  testSelectiveProxyRoute,
} from '../lib/selective-proxy.js';

export async function proxyRoutes(app: FastifyInstance) {
  app.get('/api/proxy/status', async () => {
    // Sync metadata from DB so the UI reflects changes even if another replica updated it.
    const status = getSelectiveProxyStatus();
    if (!status.configured && !status.updatedAt) {
      const loaded = await loadSelectiveProxySettings();
      if (loaded.source === 'ui' && loaded.settings.upstreamUrl) {
        return {
          ...status,
          enabled: loaded.settings.enabled,
          configured: true,
          upstream: redactProxyUrl(loaded.settings.upstreamUrl),
          proxyHosts: loaded.settings.proxyHosts,
          directHosts: loaded.settings.directHosts,
          injectContainers: loaded.settings.injectContainers,
          source: loaded.source,
          updatedAt: loaded.updatedAt,
        };
      }
    }
    return status;
  });

  app.put('/api/proxy/settings', async (req, reply) => {
    const body = (req.body || {}) as {
      enabled?: boolean;
      upstreamUrl?: string;
      clearUpstream?: boolean;
      proxyHosts?: string[] | string;
      directHosts?: string[] | string;
      injectContainers?: boolean;
    };
    try {
      const updated = await saveSelectiveProxySettings({
        enabled: body.enabled,
        upstreamUrl: body.upstreamUrl,
        clearUpstream: body.clearUpstream,
        proxyHosts: body.proxyHosts,
        directHosts: body.directHosts,
        injectContainers: body.injectContainers,
      });
      if (updated.enabled && updated.running) {
        void syncSelectiveProxyNetworks();
      }
      await recordAudit({
        action: 'proxy.update',
        targetType: 'settings',
        targetId: 'selective_proxy',
        targetName: 'Selective Proxy',
        detail: {
          enabled: updated.enabled,
          upstream: updated.upstream,
          proxyHostsCount: updated.proxyHosts.length,
          directHostsCount: updated.directHosts.length,
          injectContainers: updated.injectContainers,
        },
      });
      return updated;
    } catch (err: any) {
      return reply.code(400).send({ error: err?.message || 'Invalid proxy settings' });
    }
  });

  app.post('/api/proxy/test', async (req, reply) => {
    const body = (req.body || {}) as { host?: string };
    const host = String(body.host || '').trim();
    if (!host) return reply.code(400).send({ error: 'Enter a domain or IP to test' });
    return testSelectiveProxyRoute(host);
  });

  app.post('/api/proxy/stats/reset', async () => {
    return { stats: resetSelectiveProxyStats() };
  });
}
