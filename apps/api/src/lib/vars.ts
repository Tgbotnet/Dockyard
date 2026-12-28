import { resolveVariables, internalHostname, defaultDomain } from '@railclone/shared';
import { config } from '../config.js';
import { query } from '../db.js';
import { decrypt, encrypt } from './crypto.js';

export interface ServiceRow {
  id: string;
  project_id: string;
  name: string;
  source_type: 'repo' | 'image';
  repo_url: string | null;
  branch: string | null;
  dockerfile_path: string | null;
  image: string | null;
  start_command: string | null;
  build_command: string | null;
  port: number | null;
  healthcheck_path: string;
  check_type: 'http' | 'tcp' | 'none';
  cpu_limit: string | null;
  memory_limit: number | null;
  public_networking: boolean;
  auto_deploy: boolean;
  webhook_secret: string | null;
  git_username: string | null;
  git_token_enc: string | null;
  registry_server: string | null;
  registry_username: string | null;
  registry_password_enc: string | null;
  host_port: number | null;
  pos_x: number;
  pos_y: number;
  created_at: string;
  updated_at: string;
}

export interface EnvRow {
  id: string;
  project_id: string;
  name: string;
  is_default: boolean;
}

export interface ProjectRow {
  id: string;
  name: string;
}

/** Encrypt and store a variable value (service-scoped when serviceId is given). */
export async function setVariable(
  environmentId: string,
  serviceId: string | null,
  key: string,
  value: string
): Promise<void> {
  await query(
    `INSERT INTO variables (environment_id, service_id, key, value_enc)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (environment_id, COALESCE(service_id, '00000000-0000-0000-0000-000000000000'::uuid), key)
     DO UPDATE SET value_enc = EXCLUDED.value_enc, updated_at = now()`,
    [environmentId, serviceId, key, encrypt(value)]
  );
}

export async function deleteVariable(
  environmentId: string,
  serviceId: string | null,
  key: string
): Promise<void> {
  if (serviceId) {
    await query('DELETE FROM variables WHERE environment_id = $1 AND service_id = $2 AND key = $3', [
      environmentId,
      serviceId,
      key,
    ]);
  } else {
    await query(
      'DELETE FROM variables WHERE environment_id = $1 AND service_id IS NULL AND key = $2',
      [environmentId, key]
    );
  }
}

export async function getRawVariables(environmentId: string): Promise<{
  shared: Record<string, string>;
  services: Record<string, Record<string, string>>;
}> {
  const rows = await query(
    `SELECT v.key, v.value_enc, v.service_id, s.name AS service_name
       FROM variables v
       LEFT JOIN services s ON s.id = v.service_id
      WHERE v.environment_id = $1`,
    [environmentId]
  );
  const shared: Record<string, string> = {};
  const services: Record<string, Record<string, string>> = {};
  for (const r of rows) {
    let val: string;
    try {
      val = decrypt(r.value_enc);
    } catch {
      val = '';
    }
    if (!r.service_id) shared[r.key] = val;
    else {
      const name = r.service_name || r.service_id;
      (services[name] ||= {})[r.key] = val;
    }
  }
  return { shared, services };
}

export function detectPort(service: ServiceRow, imagePort: number | null): number | null {
  if (service.port && service.port > 0) return service.port;
  if (imagePort && imagePort > 0) return imagePort;
  if (service.check_type === 'tcp') {
    const baseImg = (service.image || '').toLowerCase().replace(/^docker\.io\/library\//, '').replace(/^docker\.io\//, '');
    if (baseImg.startsWith('postgres')) return 5432;
    if (baseImg.startsWith('redis')) return 6379;
    if (baseImg.startsWith('mysql') || baseImg.startsWith('mariadb')) return 3306;
    if (baseImg.startsWith('mongo')) return 27017;
  }
  return null;
}

export function buildSpecials(opts: {
  services: ServiceRow[];
  environments: EnvRow[];
  project: ProjectRow;
  domainsByService: Map<string, string[]>;
  ports: Map<string, number | null>;
  hostPorts?: Map<string, number | null>;
}): Record<string, Record<string, string>> {
  const envName = opts.environments[0]?.name || 'production';
  const out: Record<string, Record<string, string>> = {};
  for (const svc of opts.services) {
    const domains = opts.domainsByService.get(svc.id) || [];
    const port = opts.ports.get(svc.id);
    const sp: Record<string, string> = {
      RAILWAY_PRIVATE_DOMAIN: internalHostname(svc.name),
      RAILWAY_ENVIRONMENT: envName,
      RAILWAY_ENVIRONMENT_NAME: envName,
      RAILWAY_PROJECT_NAME: opts.project.name,
      RAILWAY_SERVICE_NAME: svc.name,
    };
    if (port && port > 0) sp.PORT = String(port);
    if (domains.length > 0) sp.RAILWAY_PUBLIC_DOMAIN = domains[0];
    const hp = opts.hostPorts?.get(svc.id);
    if (hp) sp.RAILWAY_TCP_PROXY_PORT = String(hp);
    out[svc.name] = sp;
  }
  return out;
}

/** Resolve the final runtime environment for one service in one environment. */
export async function resolveServiceEnv(opts: {
  service: ServiceRow;
  environment: EnvRow;
  project: ProjectRow;
  services: ServiceRow[];
  domainsByService: Map<string, string[]>;
  ports: Map<string, number | null>;
  hostPorts?: Map<string, number | null>;
  lenient?: boolean;
}): Promise<Record<string, string>> {
  const { shared, services: vars } = await getRawVariables(opts.environment.id);
  const specials = buildSpecials({
    services: opts.services,
    environments: [opts.environment],
    project: opts.project,
    domainsByService: opts.domainsByService,
    ports: opts.ports,
    hostPorts: opts.hostPorts,
  });
  for (const name of Object.keys(specials)) {
    specials[name].RAILWAY_ENVIRONMENT_NAME = opts.environment.name;
  }
  return resolveVariables({
    variables: vars,
    shared,
    serviceName: opts.service.name,
    specials,
    lenient: opts.lenient,
  });
}

export async function getServicePorts(
  services: ServiceRow[],
  detect: (svc: ServiceRow) => Promise<number | null>
): Promise<Map<string, number | null>> {
  const map = new Map<string, number | null>();
  for (const s of services) map.set(s.id, await detect(s));
  return map;
}

export function generatedHost(serviceName: string, envName: string): string {
  return defaultDomain(serviceName, envName, config.publicBaseDomain);
}

export async function getDomainsByService(
  environmentId: string,
  serviceIds?: string[]
): Promise<Map<string, string[]>> {
  const rows = await query(
    'SELECT service_id, host FROM domains WHERE environment_id = $1 ORDER BY created_at ASC',
    [environmentId]
  );
  const map = new Map<string, string[]>();
  for (const r of rows) {
    if (serviceIds && !serviceIds.includes(r.service_id)) continue;
    const arr = map.get(r.service_id) || [];
    arr.push(r.host);
    map.set(r.service_id, arr);
  }
  return map;
}
