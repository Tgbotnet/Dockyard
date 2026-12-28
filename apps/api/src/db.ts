import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

export const SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS environments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  source_type text NOT NULL DEFAULT 'image' CHECK (source_type IN ('repo', 'image')),
  repo_url text,
  branch text DEFAULT 'main',
  dockerfile_path text,
  image text,
  start_command text,
  build_command text,
  port integer,
  healthcheck_path text NOT NULL DEFAULT '/',
  check_type text NOT NULL DEFAULT 'http' CHECK (check_type IN ('http', 'tcp', 'none')),
  cpu_limit numeric(5,2),
  memory_limit integer,
  public_networking boolean NOT NULL DEFAULT true,
  auto_deploy boolean NOT NULL DEFAULT true,
  webhook_secret text,
  host_port integer,
  pos_x double precision NOT NULL DEFAULT 0,
  pos_y double precision NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS edges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_id uuid NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  source_service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  target_service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (environment_id, source_service_id, target_service_id)
);

CREATE TABLE IF NOT EXISTS deployments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  environment_id uuid NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','building','deploying','active','failed','crashed','stopped','removed','rolled_back')),
  image_tag text,
  container_id text,
  container_name text,
  commit_sha text,
  commit_message text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS deployments_service_idx ON deployments (service_id, environment_id, created_at DESC);
-- One active deployment per service and environment, enforced by the database.
-- The deploy transaction stops the previous active row before activating the new
-- one, so this can never be violated by a concurrent deploy.
CREATE UNIQUE INDEX IF NOT EXISTS deployments_one_active_idx
  ON deployments (service_id, environment_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS variables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_id uuid NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  service_id uuid REFERENCES services(id) ON DELETE CASCADE,
  key text NOT NULL,
  value_enc text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS variables_unique_idx
  ON variables (environment_id, COALESCE(service_id, '00000000-0000-0000-0000-000000000000'::uuid), key);

CREATE TABLE IF NOT EXISTS volumes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  environment_id uuid NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  name text NOT NULL,
  docker_name text NOT NULL,
  mount_path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  environment_id uuid NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  host text NOT NULL,
  is_generated boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (environment_id, host)
);

CREATE TABLE IF NOT EXISTS build_logs (
  id bigserial PRIMARY KEY,
  deployment_id uuid NOT NULL REFERENCES deployments(id) ON DELETE CASCADE,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS build_logs_deploy_idx ON build_logs (deployment_id, id);

CREATE TABLE IF NOT EXISTS volumes_meta (
  id integer PRIMARY KEY DEFAULT 1
);

CREATE TABLE IF NOT EXISTS app_settings (
  key text PRIMARY KEY,
  value_enc text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS login_events (
  id bigserial PRIMARY KEY,
  username text NOT NULL,
  ip text,
  success boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_events_created_idx ON login_events (created_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id bigserial PRIMARY KEY,
  actor text NOT NULL DEFAULT 'admin',
  action text NOT NULL,
  target_type text,
  target_id text,
  target_name text,
  project_id uuid REFERENCES projects(id) ON DELETE SET NULL,
  environment_id uuid REFERENCES environments(id) ON DELETE SET NULL,
  detail jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_created_idx ON audit_events (created_at DESC);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id bigserial PRIMARY KEY,
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  event text NOT NULL,
  delivery_id text,
  status text NOT NULL,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_service_idx ON webhook_deliveries (service_id, created_at DESC);

CREATE TABLE IF NOT EXISTS metrics_samples (
  id bigserial PRIMARY KEY,
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  environment_id uuid NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  cpu_percent double precision NOT NULL DEFAULT 0,
  memory_bytes bigint NOT NULL DEFAULT 0,
  memory_limit bigint NOT NULL DEFAULT 0,
  net_rx bigint NOT NULL DEFAULT 0,
  net_tx bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS metrics_samples_lookup_idx ON metrics_samples (service_id, environment_id, created_at DESC);

ALTER TABLE services ADD COLUMN IF NOT EXISTS restart_policy text NOT NULL DEFAULT 'unless-stopped';
ALTER TABLE domains ADD COLUMN IF NOT EXISTS last_verified_at timestamptz;
ALTER TABLE domains ADD COLUMN IF NOT EXISTS last_verify_status text;
ALTER TABLE domains ADD COLUMN IF NOT EXISTS cf_synced boolean NOT NULL DEFAULT false;
ALTER TABLE domains ADD COLUMN IF NOT EXISTS cf_zone_id text;
ALTER TABLE domains ADD COLUMN IF NOT EXISTS cf_record_id text;
ALTER TABLE domains ADD COLUMN IF NOT EXISTS cf_sync_error text;
ALTER TABLE domains ADD COLUMN IF NOT EXISTS cf_synced_at timestamptz;
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS port integer;
ALTER TABLE services ADD COLUMN IF NOT EXISTS git_username text;
ALTER TABLE services ADD COLUMN IF NOT EXISTS git_token_enc text;
ALTER TABLE services ADD COLUMN IF NOT EXISTS registry_server text;
ALTER TABLE services ADD COLUMN IF NOT EXISTS registry_username text;
ALTER TABLE services ADD COLUMN IF NOT EXISTS registry_password_enc text;
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS docker_id text;
`;

/**
 * Postgres rejects any text value containing a NUL byte (0x00) with
 * "invalid byte sequence for encoding UTF8". Docker and container logs do
 * contain them, so every string parameter is scrubbed before it is sent.
 */
function sanitizeParam(value: any): any {
  if (typeof value === 'string') {
    return value.includes('\u0000') ? value.replace(/\u0000/g, '') : value;
  }
  if (Array.isArray(value)) return value.map(sanitizeParam);
  return value;
}

export async function query<T extends pg.QueryResultRow = any>(
  text: string,
  params: any[] = []
): Promise<T[]> {
  const res = await pool.query<T>(text, params.map(sanitizeParam));
  return res.rows;
}

export async function queryOne<T extends pg.QueryResultRow = any>(
  text: string,
  params: any[] = []
): Promise<T | undefined> {
  const rows = await query<T>(text, params);
  return rows[0];
}

export async function initDb(retries = 15, delayMs = 2000): Promise<void> {
  let lastErr: any;
  for (let i = 1; i <= retries; i++) {
    try {
      await pool.query(SCHEMA_SQL);
      return;
    } catch (err: any) {
      lastErr = err;
      console.warn(`[db] waiting for Postgres (${i}/${retries}): ${err?.message || err}`);
      if (i < retries) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

export function uuidOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}
