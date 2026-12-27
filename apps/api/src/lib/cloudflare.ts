import crypto from 'node:crypto';
import { config } from '../config.js';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';

export interface ParsedTunnelToken {
  accountId: string | null;
  tunnelId: string | null;
}

/**
 * Safely extract `accountId` ("a") and `tunnelId` ("t") from a Cloudflare Tunnel token.
 * Never returns or logs the tunnel secret ("s").
 */
export function parseTunnelToken(token?: string): ParsedTunnelToken {
  if (!token) return { accountId: null, tunnelId: null };
  try {
    const json = JSON.parse(Buffer.from(token.trim(), 'base64').toString('utf8')) as {
      a?: string;
      t?: string;
    };
    return {
      accountId: typeof json.a === 'string' && json.a ? json.a : null,
      tunnelId: typeof json.t === 'string' && json.t ? json.t : null,
    };
  } catch {
    return { accountId: null, tunnelId: null };
  }
}

export function getEffectiveCloudflareIds() {
  const parsed = parseTunnelToken(config.cloudflareTunnelToken);
  const accountId = config.cloudflareAccountId || parsed.accountId;
  const tunnelId = config.cloudflareTunnelId || parsed.tunnelId;
  const apiToken = config.cloudflareApiToken;
  const originUrl = config.cloudflareTunnelOrigin || `http://localhost:${config.publicProxyPort || '8080'}`;
  const cnameTarget = tunnelId ? `${tunnelId}.cfargotunnel.com` : null;

  const missing: string[] = [];
  if (!apiToken) missing.push('CLOUDFLARE_API_TOKEN');
  if (!accountId) missing.push('CLOUDFLARE_ACCOUNT_ID');
  if (!tunnelId) missing.push('CLOUDFLARE_TUNNEL_ID');

  return {
    configured: Boolean(apiToken && accountId && tunnelId),
    hasApiToken: Boolean(apiToken),
    accountId: accountId || null,
    tunnelId: tunnelId || null,
    defaultZoneId: config.cloudflareZoneId || null,
    originUrl,
    cnameTarget,
    missing,
  };
}

export interface DnsInstructions {
  mode: 'tunnel' | 'direct';
  cnameName: string;
  cnameTarget: string | null;
  originUrl: string;
  servicePort: number | null;
  txtName: string;
  txtValue: string;
}

export function buildDnsInstructions(host: string, servicePort?: number | null): DnsInstructions {
  const clean = host.trim().toLowerCase();
  const ids = getEffectiveCloudflareIds();
  const labels = clean.split('.');
  const sub = labels.length > 2 ? labels.slice(0, -2).join('.') : '@';
  const hash = crypto.createHash('sha256').update(`dockyard:${clean}`).digest('hex').slice(0, 16);
  return {
    mode: ids.tunnelId ? 'tunnel' : 'direct',
    cnameName: sub,
    cnameTarget: ids.cnameTarget,
    originUrl: ids.originUrl,
    servicePort: servicePort && servicePort > 0 ? servicePort : null,
    txtName: sub === '@' ? '_dockyard' : `_dockyard.${sub}`,
    txtValue: `dockyard-verify=${hash}`,
  };
}

async function cfRequest<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const token = config.cloudflareApiToken;
  if (!token) throw new Error('CLOUDFLARE_API_TOKEN is not configured');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch(`${CF_API_BASE}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers || {}),
      },
    });
    const data = (await res.json().catch(() => null)) as {
      success?: boolean;
      result?: T;
      errors?: Array<{ code?: number; message?: string }>;
    } | null;

    if (!res.ok || !data?.success) {
      const msg =
        data?.errors?.map((e) => e.message).filter(Boolean).join('; ') ||
        `Cloudflare API request failed (${res.status})`;
      throw new Error(msg);
    }
    return data.result as T;
  } finally {
    clearTimeout(timer);
  }
}

interface CfZone {
  id: string;
  name: string;
  status: string;
}

/** Find the Cloudflare zone matching a hostname (longest matching suffix). */
export async function findZoneForHost(host: string): Promise<CfZone> {
  const clean = host.trim().toLowerCase().replace(/\.$/, '');
  const { defaultZoneId } = getEffectiveCloudflareIds();

  if (defaultZoneId) {
    try {
      const z = await cfRequest<CfZone>(`/zones/${defaultZoneId}`);
      const zName = z.name.toLowerCase();
      if (clean === zName || clean.endsWith(`.${zName}`)) return z;
    } catch {
      /* fall back to zone lookup for multi-domain accounts */
    }
  }

  // Try candidate parent domain suffixes (e.g. app.sub.example.com -> sub.example.com -> example.com)
  const parts = clean.split('.');
  for (let i = 0; i <= parts.length - 2; i++) {
    const candidate = parts.slice(i).join('.');
    const zones = await cfRequest<CfZone[]>(
      `/zones?name=${encodeURIComponent(candidate)}&status=active&per_page=10`
    );
    const match = (zones || []).find((z) => z.name.toLowerCase() === candidate);
    if (match) return match;
  }

  throw new Error(
    `No active Cloudflare zone found matching "${clean}". Add the domain to your Cloudflare account or set CLOUDFLARE_ZONE_ID.`
  );
}

interface TunnelIngressRule {
  hostname?: string;
  path?: string;
  service: string;
  originRequest?: Record<string, any>;
}

interface TunnelConfigResult {
  config?: {
    ingress?: TunnelIngressRule[];
    'warp-routing'?: { enabled?: boolean };
    originRequest?: Record<string, any>;
  };
}

export interface CloudflareSyncResult {
  ok: boolean;
  tunnelSynced: boolean;
  dnsSynced: boolean;
  zoneId?: string | null;
  zoneName?: string | null;
  recordId?: string | null;
  cnameTarget: string | null;
  originUrl: string;
  action?: 'created' | 'updated' | 'unchanged';
  error?: string;
}

/**
 * Automatically add/update a hostname in:
 *  1) Cloudflare Tunnel remote ingress config (routes to Traefik origin `http://localhost:8080`)
 *  2) Cloudflare DNS (proxied CNAME -> `<tunnelId>.cfargotunnel.com`)
 */
export async function syncCloudflareDomain(
  host: string,
  opts?: { originUrl?: string; servicePort?: number | null }
): Promise<CloudflareSyncResult> {
  const clean = host.trim().toLowerCase().replace(/\.$/, '');
  const ids = getEffectiveCloudflareIds();
  const targetOrigin = opts?.originUrl || ids.originUrl;
  if (!ids.configured || !ids.accountId || !ids.tunnelId || !ids.cnameTarget) {
    return {
      ok: false,
      tunnelSynced: false,
      dnsSynced: false,
      cnameTarget: ids.cnameTarget,
      originUrl: targetOrigin,
      error: `Missing Cloudflare config: ${ids.missing.join(', ')}`,
    };
  }

  let tunnelSynced = false;
  let dnsSynced = false;
  let zoneId: string | null = null;
  let zoneName: string | null = null;
  let recordId: string | null = null;
  let action: 'created' | 'updated' | 'unchanged' = 'unchanged';

  try {
    // 1. Update Tunnel Ingress Configuration (preserve all existing rules & keep catch-all last)
    const current = await cfRequest<TunnelConfigResult>(
      `/accounts/${ids.accountId}/cfd_tunnel/${ids.tunnelId}/configurations`
    );
    const currentConfig = current?.config || {};
    const existingRules = Array.isArray(currentConfig.ingress) ? [...currentConfig.ingress] : [];

    // Separate catch-all rule (rule without hostname) from hostname rules.
    const hostRules = existingRules.filter((r) => Boolean(r.hostname));
    const catchAll = existingRules.find((r) => !r.hostname) || { service: 'http_status:404' };

    const matchIdx = hostRules.findIndex(
      (r) => (r.hostname || '').toLowerCase() === clean && !r.path
    );
    if (matchIdx >= 0) {
      if (hostRules[matchIdx].service !== targetOrigin) {
        hostRules[matchIdx] = { ...hostRules[matchIdx], hostname: clean, service: targetOrigin };
      }
    } else {
      // Insert specific hostname rules before wildcard rules so they take precedence.
      const firstWildcardIdx = hostRules.findIndex((r) => (r.hostname || '').includes('*'));
      const newRule: TunnelIngressRule = { hostname: clean, service: targetOrigin };
      if (firstWildcardIdx >= 0) hostRules.splice(firstWildcardIdx, 0, newRule);
      else hostRules.push(newRule);
    }

    await cfRequest(`/accounts/${ids.accountId}/cfd_tunnel/${ids.tunnelId}/configurations`, {
      method: 'PUT',
      body: JSON.stringify({
        config: {
          ...currentConfig,
          ingress: [...hostRules, catchAll],
        },
      }),
    });
    tunnelSynced = true;

    // 2. Upsert Proxied CNAME Record in Cloudflare DNS
    const zone = await findZoneForHost(clean);
    zoneId = zone.id;
    zoneName = zone.name;

    const existingRecords = await cfRequest<Array<{ id: string; type: string; name: string; content: string; proxied?: boolean }>>(
      `/zones/${zone.id}/dns_records?name=${encodeURIComponent(clean)}`
    );
    const matchRec = (existingRecords || []).find(
      (r) => r.name.toLowerCase() === clean && (r.type === 'CNAME' || r.type === 'A' || r.type === 'AAAA')
    );

    if (matchRec) {
      recordId = matchRec.id;
      if (
        matchRec.type === 'CNAME' &&
        matchRec.content.toLowerCase() === ids.cnameTarget.toLowerCase() &&
        matchRec.proxied === true
      ) {
        action = 'unchanged';
      } else {
        const updated = await cfRequest<{ id: string }>(
          `/zones/${zone.id}/dns_records/${matchRec.id}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              type: 'CNAME',
              name: clean,
              content: ids.cnameTarget,
              proxied: true,
              ttl: 1,
            }),
          }
        );
        recordId = updated?.id || matchRec.id;
        action = 'updated';
      }
    } else {
      const created = await cfRequest<{ id: string }>(`/zones/${zone.id}/dns_records`, {
        method: 'POST',
        body: JSON.stringify({
          type: 'CNAME',
          name: clean,
          content: ids.cnameTarget,
          proxied: true,
          ttl: 1,
        }),
      });
      recordId = created?.id || null;
      action = 'created';
    }
    dnsSynced = true;

    return {
      ok: true,
      tunnelSynced,
      dnsSynced,
      zoneId,
      zoneName,
      recordId,
      cnameTarget: ids.cnameTarget,
      originUrl: targetOrigin,
      action,
    };
  } catch (err: any) {
    return {
      ok: false,
      tunnelSynced,
      dnsSynced,
      zoneId,
      zoneName,
      recordId,
      cnameTarget: ids.cnameTarget,
      originUrl: targetOrigin,
      error: err?.message || String(err),
    };
  }
}

/**
 * Remove a hostname's Tunnel ingress rule and its tunnel CNAME DNS record safely.
 * Only deletes DNS records pointing to THIS tunnel's `.cfargotunnel.com` target.
 */
export async function removeCloudflareDomain(
  host: string,
  hint?: { zoneId?: string | null; recordId?: string | null }
): Promise<{ ok: boolean; tunnelRemoved: boolean; dnsRemoved: boolean; error?: string }> {
  const clean = host.trim().toLowerCase().replace(/\.$/, '');
  const ids = getEffectiveCloudflareIds();
  if (!ids.configured || !ids.accountId || !ids.tunnelId || !ids.cnameTarget) {
    return { ok: false, tunnelRemoved: false, dnsRemoved: false };
  }

  let tunnelRemoved = false;
  let dnsRemoved = false;
  try {
    // 1. Remove from Tunnel ingress
    const current = await cfRequest<TunnelConfigResult>(
      `/accounts/${ids.accountId}/cfd_tunnel/${ids.tunnelId}/configurations`
    );
    const currentConfig = current?.config || {};
    const existingRules = Array.isArray(currentConfig.ingress) ? currentConfig.ingress : [];
    const filtered = existingRules.filter(
      (r) => !(r.hostname && r.hostname.toLowerCase() === clean && !r.path)
    );
    if (filtered.length !== existingRules.length) {
      await cfRequest(`/accounts/${ids.accountId}/cfd_tunnel/${ids.tunnelId}/configurations`, {
        method: 'PUT',
        body: JSON.stringify({
          config: {
            ...currentConfig,
            ingress: filtered.length > 0 ? filtered : [{ service: 'http_status:404' }],
          },
        }),
      });
      tunnelRemoved = true;
    }

    // 2. Remove matching CNAME DNS record pointing to this tunnel
    const zoneId = hint?.zoneId || (await findZoneForHost(clean).then((z) => z.id).catch(() => null));
    if (zoneId) {
      const records = await cfRequest<Array<{ id: string; type: string; name: string; content: string }>>(
        `/zones/${zoneId}/dns_records?name=${encodeURIComponent(clean)}&type=CNAME`
      ).catch(() => []);
      for (const r of records || []) {
        if (
          (hint?.recordId && r.id === hint.recordId) ||
          r.content.toLowerCase() === ids.cnameTarget.toLowerCase()
        ) {
          await cfRequest(`/zones/${zoneId}/dns_records/${r.id}`, { method: 'DELETE' }).catch(() => {});
          dnsRemoved = true;
        }
      }
    }

    return { ok: true, tunnelRemoved, dnsRemoved };
  } catch (err: any) {
    return { ok: false, tunnelRemoved, dnsRemoved, error: err?.message || String(err) };
  }
}
