// Shared helpers used by both the API and the web UI (plain ESM JS, no build step).

export const SERVICE_NAME_RE = /^[a-z0-9]([a-z0-9-]{0,29}[a-z0-9])?$/;

export function normalizeName(input) {
  return String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 32)
    .replace(/-+$/g, '') || 'service';
}

/** Internal DNS name for a service on the environment's private network. */
export function internalHostname(serviceName) {
  return `${normalizeName(serviceName)}.railway.internal`;
}

/** Auto-generated public hostname. Production uses <service>.<base>; other envs use <service>-<env>.<base>. */
export function defaultDomain(serviceName, envName, baseDomain = 'up.local') {
  const svc = normalizeName(serviceName);
  const env = normalizeName(envName);
  return env === 'production' ? `${svc}.${baseDomain}` : `${svc}-${env}.${baseDomain}`;
}

const REF_RE = /\$\{\{\s*([^}]+?)\s*\}\}/g;

/**
 * Resolve Railway-style variable references.
 *
 * @param {object} input
 * @param {Record<string, Record<string,string>>} input.variables  raw variables per service name
 * @param {Record<string,string>} input.shared                     raw shared (environment-level) variables
 * @param {string} input.serviceName                               target service
 * @param {Record<string, Record<string,string>>} [input.specials] built-in variables per service
 * @param {boolean} [input.lenient]                                keep raw text on missing refs instead of throwing
 * @returns {Record<string,string>} resolved variables for the target service
 */
export function resolveVariables({ variables, shared, serviceName, specials = {}, lenient = false }) {
  const nameMap = new Map(Object.keys(variables).map((n) => [n.toLowerCase(), n]));
  const getName = (n) => nameMap.get(String(n).toLowerCase()) || n;
  const rawFor = (svc) => (svc === null ? shared || {} : variables[getName(svc)] || {});
  const self = getName(serviceName);

  function resolveKey(svc, key, stack) {
    const canonical = svc === null ? 'shared' : getName(svc);
    const id = `${canonical}.${key}`;
    if (stack.has(id)) {
      throw new Error(`Circular variable reference: ${[...stack, id].join(' -> ')}`);
    }
    const raw = rawFor(svc)[key];
    if (raw === undefined) {
      // built-ins for a service, or inherited built-ins for shared lookups from that service
      const sp = specials[canonical];
      if (svc !== null && sp && sp[key] !== undefined) return String(sp[key]);
      if (svc === null && key === 'RAILWAY_ENVIRONMENT') {
        // shared lookup of environment info falls back to target service specials
        const own = specials[self];
        if (own && own[key] !== undefined) return String(own[key]);
      }
      if (lenient) return `\${{${svc === null ? 'shared' : canonical}.${key}}}`;
      throw new Error(`Missing variable ${id}`);
    }
    return resolveString(raw, canonical, new Set([...stack, id]));
  }

  function resolveString(value, svc, stack) {
    return String(value).replace(REF_RE, (_m, ref) => {
      const trimmed = ref.trim();
      const dot = trimmed.indexOf('.');
      if (dot > 0) {
        const svcPart = trimmed.slice(0, dot);
        const keyPart = trimmed.slice(dot + 1);
        if (svcPart.toLowerCase() === 'shared') return resolveKey(null, keyPart, stack);
        return resolveKey(svcPart, keyPart, stack);
      }
      // No dot: prefer the current service, then shared.
      if (svc !== null) {
        const cur = rawFor(svc);
        if (Object.prototype.hasOwnProperty.call(cur, trimmed)) return resolveKey(svc, trimmed, stack);
      }
      return resolveKey(null, trimmed, stack);
    });
  }

  const out = {};
  const own = variables[self] || {};
  for (const key of Object.keys(own)) {
    out[key] = resolveKey(self, key, new Set());
  }
  // built-ins that are not explicitly defined are exposed too
  const sp = specials[self] || {};
  for (const key of Object.keys(sp)) {
    if (!(key in out)) out[key] = String(sp[key]);
  }
  return out;
}

/** Parse a raw .env file body into key/value pairs. */
export function parseEnvFile(text) {
  const out = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    let key = line.slice(0, eq).trim().replace(/^export\s+/, '');
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

/** Serialize key/value pairs to a .env file body. */
export function serializeEnvFile(obj) {
  return Object.entries(obj || {})
    .map(([k, v]) => {
      const s = String(v ?? '');
      const needsQuote = /\s|#|["'\\]/.test(s);
      return `${k}=${needsQuote ? JSON.stringify(s) : s}`;
    })
    .join('\n');
}

/** Validate a custom hostname (no scheme, no path). */
export function isValidHost(host) {
  return /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(String(host || '').trim());
}
