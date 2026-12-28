import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { config } from '../config.js';
import { query, queryOne } from '../db.js';
import { decrypt, encrypt } from './crypto.js';

const SETTINGS_KEY = 'selective_proxy';

export interface SelectiveProxySettings {
  enabled: boolean;
  upstreamUrl: string;
  proxyHosts: string[];
  directHosts: string[];
  injectContainers: boolean;
}

export interface SelectiveProxyPublicConfig {
  enabled: boolean;
  running: boolean;
  configured: boolean;
  hasPassword: boolean;
  upstream: string | null;
  listenHost: string;
  listenPort: number;
  proxyHosts: string[];
  directHosts: string[];
  defaultTelegramCidrs: string[];
  injectContainers: boolean;
  source: 'ui' | 'env' | 'default';
  updatedAt: string | null;
  stats: ProxyStats;
}

/**
 * Official Telegram Data Center IPv4 & IPv6 ranges used by MTProto clients
 * (Telethon, Pyrogram, GramJS, TDLib, gotd, MadelineProto, etc.).
 *
 * When SELECTIVE_PROXY_HOSTS is not explicitly overridden, only traffic to
 * these Telegram DC ranges is routed through the upstream HTTP proxy. Every
 * other destination uses the server's normal direct connection to save proxy
 * bandwidth.
 */
export const DEFAULT_TELEGRAM_DC_CIDRS = [
  // IPv4 Telegram DCs
  '149.154.160.0/20',
  '91.108.4.0/22',
  '91.108.8.0/22',
  '91.108.12.0/22',
  '91.108.16.0/22',
  '91.108.20.0/22',
  '91.108.56.0/22',
  '91.105.192.0/23',
  '185.76.151.0/24',
  // IPv6 Telegram DCs
  '2001:b28:f23d::/48',
  '2001:b28:f23f::/48',
  '2001:67c:4e8::/48',
];

export const DEFAULT_NO_PROXY =
  'localhost,127.0.0.1,::1,.localhost,.local,.railway.internal,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16';

const PRIVATE_CIDRS_RAW = [
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
];

const PRIVATE_HOST_SUFFIXES = ['localhost', '.localhost', '.local', '.internal'];

const DNS_CACHE_TTL_MS = 60_000;
const DNS_CACHE_MAX = 1000;
const CONNECT_TIMEOUT_MS = 15_000;
const IDLE_TIMEOUT_MS = 120_000;

interface CidrV4 {
  network: number;
  mask: number;
}

interface CidrV6 {
  network: bigint;
  mask: bigint;
}

export interface ParsedProxyRules {
  raw: string[];
  exactHosts: Set<string>;
  suffixHosts: string[];
  cidrsV4: CidrV4[];
  cidrsV6: CidrV6[];
}

export interface UpstreamProxyConfig {
  raw: string;
  protocol: 'http:' | 'https:';
  host: string;
  port: number;
  authHeader: string | null;
}

export interface ProxyDecision {
  useProxy: boolean;
  reason: 'private' | 'direct-rule' | 'host-rule' | 'ip-rule' | 'dns-ip-rule' | 'default-direct';
}

export interface ProxyStats {
  proxiedRequests: number;
  directRequests: number;
  proxiedBytes: number;
  directBytes: number;
  blockedClients: number;
  errors: number;
}

const stats: ProxyStats = {
  proxiedRequests: 0,
  directRequests: 0,
  proxiedBytes: 0,
  directBytes: 0,
  blockedClients: 0,
  errors: 0,
};

const dnsCache = new Map<string, { ips: string[]; expiresAt: number }>();

let activeServer: http.Server | null = null;
let activeEnabled = false;
let activeUpstream: UpstreamProxyConfig | null = null;
let activeProxyRules: ParsedProxyRules = parseProxyRules(DEFAULT_TELEGRAM_DC_CIDRS);
let activeDirectRules: ParsedProxyRules = parseProxyRules([]);
let activeInjectContainers = true;
let activeSource: 'ui' | 'env' | 'default' = 'default';
let activeUpdatedAt: string | null = null;

function parseIpv4(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value >>> 0;
}

function expandIpv6(ip: string): bigint | null {
  const clean = ip.split('%')[0] || '';
  if (!clean.includes(':')) return null;

  // Handle IPv4-mapped / embedded IPv4 tail (e.g. ::ffff:149.154.167.50)
  let work = clean;
  const lastColon = work.lastIndexOf(':');
  if (lastColon !== -1 && work.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4(work.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = work.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = halves.length === 2 ? 8 - left.length - right.length : 0;
  if (halves.length === 2 && missing < 0) return null;
  const groups = halves.length === 2 ? [...left, ...Array<string>(missing).fill('0'), ...right] : left;
  if (groups.length !== 8) return null;

  let result = 0n;
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    result = (result << 16n) | BigInt(parseInt(g, 16));
  }
  return result;
}

function unwrapIpv4Mapped(ip: string): string {
  const lower = ip.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const tail = lower.slice(7);
    if (parseIpv4(tail) !== null) return tail;
  }
  return lower;
}

export function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

function addCidrOrIp(entry: string, target: ParsedProxyRules): boolean {
  const slash = entry.indexOf('/');
  const addrPart = normalizeHost(slash >= 0 ? entry.slice(0, slash) : entry);
  const prefixRaw = slash >= 0 ? entry.slice(slash + 1).trim() : null;

  const v4 = parseIpv4(addrPart);
  if (v4 !== null) {
    const bits = prefixRaw === null ? 32 : Number(prefixRaw);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    target.cidrsV4.push({ network: (v4 & mask) >>> 0, mask });
    return true;
  }

  const v6 = expandIpv6(addrPart);
  if (v6 !== null) {
    const bits = prefixRaw === null ? 128 : Number(prefixRaw);
    if (!Number.isInteger(bits) || bits < 0 || bits > 128) return false;
    const allOnes = (1n << 128n) - 1n;
    const mask = bits === 0 ? 0n : (allOnes << BigInt(128 - bits)) & allOnes;
    target.cidrsV6.push({ network: v6 & mask, mask });
    return true;
  }

  return false;
}

export function parseProxyRules(rawList: string | string[]): ParsedProxyRules {
  const entries = (Array.isArray(rawList) ? rawList : rawList.split(/[,\s]+/))
    .map((s) => s.trim())
    .filter(Boolean);

  const rules: ParsedProxyRules = {
    raw: entries,
    exactHosts: new Set(),
    suffixHosts: [],
    cidrsV4: [],
    cidrsV6: [],
  };

  for (const entry of entries) {
    if (addCidrOrIp(entry, rules)) continue;
    const norm = normalizeHost(entry);
    if (!norm) continue;
    if (norm.startsWith('*.')) {
      const suffix = norm.slice(1); // ".example.com"
      if (suffix.length > 1) rules.suffixHosts.push(suffix);
    } else if (norm.startsWith('.')) {
      if (norm.length > 1) rules.suffixHosts.push(norm);
    } else {
      rules.exactHosts.add(norm);
    }
  }
  return rules;
}

const PRIVATE_RULES = parseProxyRules([...PRIVATE_CIDRS_RAW, ...PRIVATE_HOST_SUFFIXES]);

function matchesHostname(host: string, rules: ParsedProxyRules): boolean {
  if (rules.exactHosts.has(host)) return true;
  for (const suffix of rules.suffixHosts) {
    if (host.endsWith(suffix) || host === suffix.slice(1)) return true;
  }
  return false;
}

function matchesIp(ipRaw: string, rules: ParsedProxyRules): boolean {
  const ip = unwrapIpv4Mapped(normalizeHost(ipRaw));
  const v4 = parseIpv4(ip);
  if (v4 !== null) {
    for (const cidr of rules.cidrsV4) {
      if (((v4 & cidr.mask) >>> 0) === cidr.network) return true;
    }
    return false;
  }
  const v6 = expandIpv6(ip);
  if (v6 !== null) {
    for (const cidr of rules.cidrsV6) {
      if ((v6 & cidr.mask) === cidr.network) return true;
    }
  }
  return false;
}

function isPrivateClientIp(remoteAddress?: string): boolean {
  if (!remoteAddress) return false;
  return matchesIp(remoteAddress, PRIVATE_RULES);
}

async function resolveHostIps(host: string): Promise<string[]> {
  const cached = dnsCache.get(host);
  if (cached && cached.expiresAt > Date.now()) return cached.ips;

  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    const ips = records.map((r) => r.address).filter(Boolean);
    if (dnsCache.size >= DNS_CACHE_MAX) {
      const oldest = dnsCache.keys().next().value;
      if (oldest !== undefined) dnsCache.delete(oldest);
    }
    dnsCache.set(host, { ips, expiresAt: Date.now() + DNS_CACHE_TTL_MS });
    return ips;
  } catch {
    return [];
  }
}

export async function shouldUseUpstreamProxy(
  rawHost: string,
  proxyRules: ParsedProxyRules,
  directRules: ParsedProxyRules
): Promise<ProxyDecision> {
  const host = normalizeHost(rawHost);
  if (!host) return { useProxy: false, reason: 'default-direct' };

  if (matchesHostname(host, PRIVATE_RULES)) {
    return { useProxy: false, reason: 'private' };
  }
  if (matchesHostname(host, directRules)) {
    return { useProxy: false, reason: 'direct-rule' };
  }

  const isIpLiteral = net.isIP(unwrapIpv4Mapped(host)) !== 0;
  if (isIpLiteral) {
    if (matchesIp(host, PRIVATE_RULES)) return { useProxy: false, reason: 'private' };
    if (matchesIp(host, directRules)) return { useProxy: false, reason: 'direct-rule' };
    if (matchesIp(host, proxyRules)) return { useProxy: true, reason: 'ip-rule' };
    return { useProxy: false, reason: 'default-direct' };
  }

  if (matchesHostname(host, proxyRules)) {
    return { useProxy: true, reason: 'host-rule' };
  }

  // If IP/CIDR rules exist (e.g. Telegram DC ranges), resolve the hostname so
  // domains pointing at blocked DC IPs are routed through the proxy too.
  const hasIpRules =
    proxyRules.cidrsV4.length > 0 ||
    proxyRules.cidrsV6.length > 0 ||
    directRules.cidrsV4.length > 0 ||
    directRules.cidrsV6.length > 0;
  if (hasIpRules) {
    const ips = await resolveHostIps(host);
    if (ips.some((ip) => matchesIp(ip, PRIVATE_RULES))) {
      return { useProxy: false, reason: 'private' };
    }
    if (ips.some((ip) => matchesIp(ip, directRules))) {
      return { useProxy: false, reason: 'direct-rule' };
    }
    if (ips.some((ip) => matchesIp(ip, proxyRules))) {
      return { useProxy: true, reason: 'dns-ip-rule' };
    }
  }

  return { useProxy: false, reason: 'default-direct' };
}

export function parseUpstreamProxyUrl(raw: string): UpstreamProxyConfig | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Unsupported SELECTIVE_PROXY_UPSTREAM protocol "${parsed.protocol}" (expected http:// or https://)`
    );
  }
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid SELECTIVE_PROXY_UPSTREAM port: ${parsed.port}`);
  }
  const authHeader =
    parsed.username || parsed.password
      ? `Basic ${Buffer.from(
          `${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`
        ).toString('base64')}`
      : null;
  return {
    raw: trimmed,
    protocol: parsed.protocol,
    host: normalizeHost(parsed.hostname),
    port,
    authHeader,
  };
}

export function redactProxyUrl(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.password) u.password = '***';
    return u.toString();
  } catch {
    return '(configured)';
  }
}

function parseConnectTarget(raw: string): { host: string; port: number } | null {
  const target = raw.trim();
  if (!target) return null;
  if (target.startsWith('[')) {
    const closeIdx = target.indexOf(']');
    if (closeIdx === -1) return null;
    const host = target.slice(1, closeIdx);
    const rest = target.slice(closeIdx + 1);
    const port = rest.startsWith(':') ? Number(rest.slice(1)) : 443;
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { host, port };
  }
  const lastColon = target.lastIndexOf(':');
  if (lastColon === -1) return { host: target, port: 443 };
  const host = target.slice(0, lastColon);
  const port = Number(target.slice(lastColon + 1));
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

function formatHostPort(host: string, port: number): string {
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
}

function pipeWithCounters(
  clientSocket: net.Socket,
  targetSocket: net.Socket,
  isProxied: boolean,
  initialClientData?: Buffer
): void {
  const addBytes = (n: number) => {
    if (isProxied) stats.proxiedBytes += n;
    else stats.directBytes += n;
  };

  if (initialClientData && initialClientData.length > 0) {
    targetSocket.write(initialClientData);
    addBytes(initialClientData.length);
  }

  clientSocket.on('data', (chunk) => addBytes(chunk.length));
  targetSocket.on('data', (chunk) => addBytes(chunk.length));

  clientSocket.pipe(targetSocket);
  targetSocket.pipe(clientSocket);

  const destroyBoth = () => {
    if (!clientSocket.destroyed) clientSocket.destroy();
    if (!targetSocket.destroyed) targetSocket.destroy();
  };

  clientSocket.setTimeout(IDLE_TIMEOUT_MS, destroyBoth);
  targetSocket.setTimeout(IDLE_TIMEOUT_MS, destroyBoth);
  clientSocket.on('error', destroyBoth);
  targetSocket.on('error', destroyBoth);
  clientSocket.on('close', destroyBoth);
  targetSocket.on('close', destroyBoth);
}

function openDirectTunnel(
  clientSocket: net.Socket,
  host: string,
  port: number,
  head: Buffer
): void {
  stats.directRequests++;
  const targetSocket = net.connect({ host, port });
  let established = false;
  targetSocket.setTimeout(CONNECT_TIMEOUT_MS, () => {
    if (!established) {
      stats.errors++;
      if (!clientSocket.destroyed) {
        clientSocket.end('HTTP/1.1 504 Gateway Timeout\r\n\r\n');
      }
      targetSocket.destroy();
    }
  });
  targetSocket.once('connect', () => {
    established = true;
    if (clientSocket.destroyed) {
      targetSocket.destroy();
      return;
    }
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    pipeWithCounters(clientSocket, targetSocket, false, head);
  });
  targetSocket.once('error', () => {
    if (!established) {
      stats.errors++;
      if (!clientSocket.destroyed) {
        clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      }
    }
    targetSocket.destroy();
  });
}

function openUpstreamTunnel(
  clientSocket: net.Socket,
  upstream: UpstreamProxyConfig,
  host: string,
  port: number,
  head: Buffer
): void {
  stats.proxiedRequests++;
  const hostPort = formatHostPort(host, port);
  const upstreamSocket: net.Socket =
    upstream.protocol === 'https:'
      ? tls.connect({ host: upstream.host, port: upstream.port, servername: upstream.host })
      : net.connect({ host: upstream.host, port: upstream.port });

  let settled = false;
  let buffer = Buffer.alloc(0);

  const fail = (status = '502 Bad Gateway') => {
    if (settled) return;
    settled = true;
    stats.errors++;
    if (!clientSocket.destroyed) clientSocket.end(`HTTP/1.1 ${status}\r\n\r\n`);
    if (!upstreamSocket.destroyed) upstreamSocket.destroy();
  };

  upstreamSocket.setTimeout(CONNECT_TIMEOUT_MS, () => fail('504 Gateway Timeout'));
  upstreamSocket.once('error', () => fail('502 Bad Gateway'));
  clientSocket.once('error', () => upstreamSocket.destroy());
  clientSocket.once('close', () => {
    if (!settled) upstreamSocket.destroy();
  });

  const onConnectEvent = upstream.protocol === 'https:' ? 'secureConnect' : 'connect';
  upstreamSocket.once(onConnectEvent, () => {
    const lines = [
      `CONNECT ${hostPort} HTTP/1.1`,
      `Host: ${hostPort}`,
      'Proxy-Connection: Keep-Alive',
    ];
    if (upstream.authHeader) lines.push(`Proxy-Authorization: ${upstream.authHeader}`);
    upstreamSocket.write(`${lines.join('\r\n')}\r\n\r\n`);
  });

  const onData = (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    const headerEnd = buffer.indexOf('\r\n\r\n');
    if (headerEnd === -1) {
      if (buffer.length > 16384) fail('502 Bad Gateway');
      return;
    }
    upstreamSocket.removeListener('data', onData);
    settled = true;

    const headerText = buffer.subarray(0, headerEnd).toString('latin1');
    const statusLine = headerText.split('\r\n')[0] || '';
    const remainder = buffer.subarray(headerEnd + 4);

    if (!/^HTTP\/1\.[01]\s+2\d\d\b/i.test(statusLine)) {
      stats.errors++;
      if (!clientSocket.destroyed) {
        clientSocket.end(`${statusLine || 'HTTP/1.1 502 Bad Gateway'}\r\n\r\n`);
      }
      upstreamSocket.destroy();
      return;
    }

    if (clientSocket.destroyed) {
      upstreamSocket.destroy();
      return;
    }
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (remainder.length > 0) {
      clientSocket.write(remainder);
      stats.proxiedBytes += remainder.length;
    }
    pipeWithCounters(clientSocket, upstreamSocket, true, head);
  };

  upstreamSocket.on('data', onData);
}

function cleanRequestHeaders(headers: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
  const out: http.OutgoingHttpHeaders = {};
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined) continue;
    const lower = k.toLowerCase();
    if (lower === 'proxy-authorization' || lower === 'proxy-connection') continue;
    out[k] = v;
  }
  return out;
}

function handleHttpRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  upstream: UpstreamProxyConfig,
  proxyRules: ParsedProxyRules,
  directRules: ParsedProxyRules
): void {
  if (!isPrivateClientIp(req.socket.remoteAddress)) {
    stats.blockedClients++;
    res.writeHead(403, { 'content-type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  let targetUrl: URL;
  try {
    const rawUrl = req.url || '/';
    if (/^https?:\/\//i.test(rawUrl)) {
      targetUrl = new URL(rawUrl);
    } else if (req.headers.host) {
      targetUrl = new URL(`http://${req.headers.host}${rawUrl}`);
    } else {
      res.writeHead(400, { 'content-type': 'text/plain' });
      res.end('Bad Request: missing target host');
      return;
    }
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain' });
    res.end('Bad Request: invalid URL');
    return;
  }

  void shouldUseUpstreamProxy(targetUrl.hostname, proxyRules, directRules)
    .then((decision) => {
      const headers = cleanRequestHeaders(req.headers);
      headers.host = targetUrl.host;

      const isProxied = decision.useProxy;
      if (isProxied) {
        stats.proxiedRequests++;
        if (upstream.authHeader) headers['proxy-authorization'] = upstream.authHeader;
      } else {
        stats.directRequests++;
      }

      const addBytes = (n: number) => {
        if (isProxied) stats.proxiedBytes += n;
        else stats.directBytes += n;
      };

      const reqOpts: http.RequestOptions = isProxied
        ? {
            hostname: upstream.host,
            port: upstream.port,
            method: req.method,
            path: targetUrl.href,
            headers,
            timeout: CONNECT_TIMEOUT_MS,
          }
        : {
            hostname: targetUrl.hostname,
            port: targetUrl.port ? Number(targetUrl.port) : targetUrl.protocol === 'https:' ? 443 : 80,
            method: req.method,
            path: `${targetUrl.pathname}${targetUrl.search}`,
            headers,
            timeout: CONNECT_TIMEOUT_MS,
          };

      const transport = isProxied
        ? upstream.protocol === 'https:'
          ? https
          : http
        : targetUrl.protocol === 'https:'
          ? https
          : http;

      const outReq = transport.request(reqOpts, (outRes) => {
        res.writeHead(outRes.statusCode || 502, outRes.headers);
        outRes.on('data', (chunk: Buffer) => addBytes(chunk.length));
        outRes.pipe(res);
      });

      outReq.on('timeout', () => {
        outReq.destroy(new Error('Upstream timeout'));
      });
      outReq.on('error', () => {
        stats.errors++;
        if (!res.headersSent) {
          res.writeHead(502, { 'content-type': 'text/plain' });
          res.end('Bad Gateway');
        } else {
          res.destroy();
        }
      });

      req.on('data', (chunk: Buffer) => addBytes(chunk.length));
      req.pipe(outReq);
    })
    .catch(() => {
      stats.errors++;
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain' });
        res.end('Bad Gateway');
      }
    });
}

function envDefaultSettings(): SelectiveProxySettings {
  const upstreamUrl = config.selectiveProxyUpstream || '';
  return {
    enabled: Boolean(upstreamUrl),
    upstreamUrl,
    proxyHosts:
      config.selectiveProxyHosts.length > 0 ? config.selectiveProxyHosts : [...DEFAULT_TELEGRAM_DC_CIDRS],
    directHosts: [...config.selectiveProxyDirectHosts],
    injectContainers: config.selectiveProxyInjectContainers,
  };
}

function normalizeHostList(input: unknown): string[] {
  const raw = Array.isArray(input)
    ? input.flatMap((x) => String(x || '').split(/[,\s]+/))
    : typeof input === 'string'
      ? input.split(/[,\s]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export async function loadSelectiveProxySettings(): Promise<{
  settings: SelectiveProxySettings;
  source: 'ui' | 'env' | 'default';
  updatedAt: string | null;
}> {
  try {
    const row = await queryOne<{ value_enc: string; updated_at: string }>(
      'SELECT value_enc, updated_at FROM app_settings WHERE key = $1',
      [SETTINGS_KEY]
    );
    if (row?.value_enc) {
      const parsed = JSON.parse(decrypt(row.value_enc)) as Partial<SelectiveProxySettings>;
      const envDef = envDefaultSettings();
      return {
        settings: {
          enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : envDef.enabled,
          upstreamUrl: typeof parsed.upstreamUrl === 'string' ? parsed.upstreamUrl.trim() : envDef.upstreamUrl,
          proxyHosts: Array.isArray(parsed.proxyHosts)
            ? normalizeHostList(parsed.proxyHosts)
            : envDef.proxyHosts,
          directHosts: Array.isArray(parsed.directHosts)
            ? normalizeHostList(parsed.directHosts)
            : envDef.directHosts,
          injectContainers:
            typeof parsed.injectContainers === 'boolean'
              ? parsed.injectContainers
              : envDef.injectContainers,
        },
        source: 'ui',
        updatedAt: row.updated_at || null,
      };
    }
  } catch (err: any) {
    console.warn(`[selective-proxy] failed to read DB settings: ${err?.message || err}`);
  }
  const envDef = envDefaultSettings();
  return {
    settings: envDef,
    source: envDef.upstreamUrl ? 'env' : 'default',
    updatedAt: null,
  };
}

function ensureServerListening(): http.Server {
  if (activeServer) return activeServer;

  const server = http.createServer((req, res) => {
    if (!activeEnabled || !activeUpstream) {
      // Even when disabled, forward direct (never consume upstream proxy) if something still points here.
      const dummyUpstream: UpstreamProxyConfig = {
        raw: '',
        protocol: 'http:',
        host: '127.0.0.1',
        port: 1,
        authHeader: null,
      };
      handleHttpRequest(req, res, dummyUpstream, parseProxyRules([]), activeDirectRules);
      return;
    }
    handleHttpRequest(req, res, activeUpstream, activeProxyRules, activeDirectRules);
  });

  server.on('connect', (req, clientSocket, head) => {
    const socket = clientSocket as net.Socket;
    if (!isPrivateClientIp(socket.remoteAddress)) {
      stats.blockedClients++;
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }

    const parsed = parseConnectTarget(req.url || '');
    if (!parsed) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }

    if (!activeEnabled || !activeUpstream) {
      openDirectTunnel(socket, parsed.host, parsed.port, head);
      return;
    }

    const currentUpstream = activeUpstream;
    const currentProxyRules = activeProxyRules;
    const currentDirectRules = activeDirectRules;

    void shouldUseUpstreamProxy(parsed.host, currentProxyRules, currentDirectRules)
      .then((decision) => {
        if (decision.useProxy) {
          openUpstreamTunnel(socket, currentUpstream, parsed.host, parsed.port, head);
        } else {
          openDirectTunnel(socket, parsed.host, parsed.port, head);
        }
      })
      .catch(() => {
        stats.errors++;
        if (!socket.destroyed) socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      });
  });

  server.on('clientError', (_err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });

  server.on('error', (err: any) => {
    console.error(`[selective-proxy] server error: ${err?.message || err}`);
  });

  server.listen(config.selectiveProxyPort, config.selectiveProxyListenHost, () => {
    console.log(
      `[selective-proxy] listening on ${config.selectiveProxyListenHost}:${config.selectiveProxyPort} ` +
        `-> upstream ${redactProxyUrl(activeUpstream?.raw) || '(none)'} ` +
        `(${activeProxyRules.raw.length} proxied rule(s), ${activeDirectRules.raw.length} direct override(s))`
    );
  });

  activeServer = server;
  return server;
}

function stopServerIfRunning(): void {
  if (!activeServer) return;
  try {
    activeServer.close();
  } catch {
    /* ignore */
  }
  activeServer = null;
}

function applyInMemory(
  settings: SelectiveProxySettings,
  source: 'ui' | 'env' | 'default',
  updatedAt: string | null
): http.Server | null {
  let upstream: UpstreamProxyConfig | null = null;
  if (settings.upstreamUrl.trim()) {
    upstream = parseUpstreamProxyUrl(settings.upstreamUrl);
  }

  activeUpstream = upstream;
  activeProxyRules = parseProxyRules(settings.proxyHosts);
  activeDirectRules = parseProxyRules(settings.directHosts);
  activeInjectContainers = settings.injectContainers;
  activeEnabled = Boolean(settings.enabled && upstream);
  activeSource = source;
  activeUpdatedAt = updatedAt;
  dnsCache.clear();

  if (activeEnabled && upstream) {
    return ensureServerListening();
  }
  stopServerIfRunning();
  return null;
}

export async function initSelectiveProxy(): Promise<http.Server | null> {
  const loaded = await loadSelectiveProxySettings();
  try {
    return applyInMemory(loaded.settings, loaded.source, loaded.updatedAt);
  } catch (err: any) {
    console.error(`[selective-proxy] disabled due to invalid config: ${err?.message || err}`);
    return null;
  }
}

export function startSelectiveProxy(): http.Server | null {
  const envDef = envDefaultSettings();
  if (!envDef.upstreamUrl) return null;
  try {
    return applyInMemory(envDef, 'env', null);
  } catch (err: any) {
    console.error(`[selective-proxy] disabled due to invalid config: ${err?.message || err}`);
    return null;
  }
}

export async function saveSelectiveProxySettings(patch: {
  enabled?: boolean;
  upstreamUrl?: string;
  clearUpstream?: boolean;
  proxyHosts?: string[] | string;
  directHosts?: string[] | string;
  injectContainers?: boolean;
}): Promise<SelectiveProxyPublicConfig> {
  const current = (await loadSelectiveProxySettings()).settings;

  let nextUpstream = current.upstreamUrl;
  if (patch.clearUpstream) {
    nextUpstream = '';
  } else if (typeof patch.upstreamUrl === 'string') {
    const trimmed = patch.upstreamUrl.trim();
    if (trimmed) {
      // Validate URL before saving (throws readable error on bad protocol/port)
      parseUpstreamProxyUrl(trimmed);
      nextUpstream = trimmed;
    }
  }

  const nextSettings: SelectiveProxySettings = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
    upstreamUrl: nextUpstream,
    proxyHosts:
      patch.proxyHosts !== undefined ? normalizeHostList(patch.proxyHosts) : current.proxyHosts,
    directHosts:
      patch.directHosts !== undefined ? normalizeHostList(patch.directHosts) : current.directHosts,
    injectContainers:
      typeof patch.injectContainers === 'boolean'
        ? patch.injectContainers
        : current.injectContainers,
  };

  if (nextSettings.enabled && !nextSettings.upstreamUrl) {
    throw new Error('Enter an upstream HTTP proxy URL before enabling the selective proxy');
  }

  const encrypted = encrypt(JSON.stringify(nextSettings));
  const row = await queryOne<{ updated_at: string }>(
    `INSERT INTO app_settings (key, value_enc, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value_enc = EXCLUDED.value_enc, updated_at = now()
     RETURNING updated_at`,
    [SETTINGS_KEY, encrypted]
  );

  applyInMemory(nextSettings, 'ui', row?.updated_at || new Date().toISOString());
  return getSelectiveProxyStatus();
}

export function resetSelectiveProxyStats(): ProxyStats {
  stats.proxiedRequests = 0;
  stats.directRequests = 0;
  stats.proxiedBytes = 0;
  stats.directBytes = 0;
  stats.blockedClients = 0;
  stats.errors = 0;
  return { ...stats };
}

export async function testSelectiveProxyRoute(rawHost: string) {
  const input = rawHost.trim();
  let host = input;
  if (/^https?:\/\//i.test(input)) {
    try {
      host = new URL(input).hostname;
    } catch {
      /* keep raw */
    }
  }
  const decision = await shouldUseUpstreamProxy(host, activeProxyRules, activeDirectRules);
  return {
    host: normalizeHost(host),
    proxyActive: activeEnabled,
    useProxy: activeEnabled ? decision.useProxy : false,
    matchedRule: decision.useProxy,
    reason: decision.reason,
    upstream: redactProxyUrl(activeUpstream?.raw || null),
  };
}

export function getSelectiveProxyStatus(): SelectiveProxyPublicConfig {
  const rawUpstream = activeUpstream?.raw || '';
  let hasPassword = false;
  if (rawUpstream) {
    try {
      hasPassword = Boolean(new URL(rawUpstream).password);
    } catch {
      hasPassword = false;
    }
  }
  return {
    enabled: activeEnabled,
    running: Boolean(activeServer?.listening),
    configured: Boolean(rawUpstream),
    hasPassword,
    upstream: redactProxyUrl(rawUpstream),
    listenHost: config.selectiveProxyListenHost,
    listenPort: config.selectiveProxyPort,
    proxyHosts: activeProxyRules.raw,
    directHosts: activeDirectRules.raw,
    defaultTelegramCidrs: DEFAULT_TELEGRAM_DC_CIDRS,
    injectContainers: activeInjectContainers,
    source: activeSource,
    updatedAt: activeUpdatedAt,
    stats: { ...stats },
  };
}
