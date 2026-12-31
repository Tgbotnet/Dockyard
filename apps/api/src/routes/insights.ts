import type { FastifyInstance } from 'fastify';
import { query } from '../db.js';
import { docker, getSystemDiskUsage, pruneDockerJunk } from '../lib/docker.js';
import { getDoctorStatus, runDoctorAction, runDockerDoctor, type DoctorActionType } from '../lib/doctor.js';
import { getActiveDeployCount } from '../lib/deploy.js';
import { computeContainerStats } from '../lib/metrics.js';
import { recordAudit } from '../lib/audit.js';
import { TEMPLATES } from './templates.js';

export async function insightRoutes(app: FastifyInstance) {
  // Merged cross-project feed: deployments + audit events + login events.
  app.get('/api/activity', async (req) => {
    const q = (req.query || {}) as { limit?: string; type?: string; projectId?: string };
    const limit = Math.min(200, Math.max(1, Number(q.limit || 80)));
    const type = q.type || 'all';

    const items: any[] = [];

    if (type === 'all' || type === 'deployment') {
      const deps = await query(
        `SELECT d.id::text AS id,
                'deployment'::text AS kind,
                COALESCE(d.finished_at, d.started_at, d.created_at) AS at,
                d.created_at,
                d.started_at,
                d.finished_at,
                p.id::text AS project_id,
                p.name AS project_name,
                s.id::text AS service_id,
                s.name AS service_name,
                e.id::text AS environment_id,
                e.name AS environment_name,
                d.status AS status,
                COALESCE(d.commit_message, d.error, d.image_tag) AS detail
           FROM deployments d
           JOIN services s ON s.id = d.service_id
           JOIN projects p ON p.id = s.project_id
           JOIN environments e ON e.id = d.environment_id
          ${
            q.projectId
              ? "WHERE p.id = $2 AND (d.status = 'active' OR COALESCE(d.finished_at, d.created_at) >= now() - interval '10 days')"
              : "WHERE (d.status = 'active' OR COALESCE(d.finished_at, d.created_at) >= now() - interval '10 days')"
          }
          ORDER BY at DESC
          LIMIT $1`,
        q.projectId ? [limit, q.projectId] : [limit]
      ).catch(() => []);
      items.push(...deps);
    }

    if (type === 'all' || type === 'audit') {
      const audits = await query(
        `SELECT a.id::text AS id,
                'audit'::text AS kind,
                a.created_at AS at,
                a.project_id::text AS project_id,
                p.name AS project_name,
                CASE WHEN a.target_type = 'service' THEN a.target_id ELSE NULL END AS service_id,
                a.target_name AS service_name,
                a.environment_id::text AS environment_id,
                e.name AS environment_name,
                a.action AS status,
                a.detail::text AS detail
           FROM audit_events a
           LEFT JOIN projects p ON p.id = a.project_id
           LEFT JOIN environments e ON e.id = a.environment_id
          ${
            q.projectId
              ? "WHERE a.project_id = $2 AND a.action <> 'auth.login' AND a.created_at >= now() - interval '7 days'"
              : "WHERE a.action <> 'auth.login' AND a.created_at >= now() - interval '7 days'"
          }
          ORDER BY a.created_at DESC
          LIMIT $1`,
        q.projectId ? [limit, q.projectId] : [limit]
      ).catch(() => []);
      items.push(...audits);
    }

    if (type === 'all' || type === 'login') {
      if (!q.projectId) {
        const logins = await query(
          `SELECT id::text AS id,
                  'login'::text AS kind,
                  created_at AS at,
                  NULL::text AS project_id,
                  NULL::text AS project_name,
                  NULL::text AS service_id,
                  username AS service_name,
                  NULL::text AS environment_id,
                  NULL::text AS environment_name,
                  CASE WHEN success THEN 'login_ok' ELSE 'login_failed' END AS status,
                  COALESCE(ip, 'unknown IP') AS detail
             FROM login_events
            WHERE created_at >= now() - interval '7 days'
            ORDER BY created_at DESC
            LIMIT $1`,
          [Math.min(limit, 50)]
        ).catch(() => []);
        items.push(...logins);
      }
    }

    items.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    return items.slice(0, limit);
  });

  app.get('/api/audit', async (req) => {
    const limit = Math.min(200, Math.max(1, Number((req.query as any)?.limit || 100)));
    return query(
      `SELECT a.*, p.name AS project_name
         FROM audit_events a
         LEFT JOIN projects p ON p.id = a.project_id
        ORDER BY a.created_at DESC
        LIMIT $1`,
      [limit]
    ).catch(() => []);
  });

  app.get('/api/usage', async () => {
    const counts = await query(
      `SELECT (SELECT count(*)::text FROM projects) AS projects,
              (SELECT count(*)::text FROM environments) AS environments,
              (SELECT count(*)::text FROM services) AS services,
              (SELECT count(*)::text FROM deployments) AS deployments,
              (SELECT count(*)::text FROM deployments WHERE status = 'active') AS active_deployments,
              (SELECT count(*)::text FROM volumes) AS volumes,
              (SELECT count(*)::text FROM domains) AS domains,
              (SELECT count(*)::text FROM variables) AS variables`
    );
    const row = counts[0] || ({} as any);
    const byStatus = await query<{ status: string; n: string }>(
      'SELECT status, count(*)::text AS n FROM deployments GROUP BY status ORDER BY n DESC'
    );
    const perProject = await query<{
      project_id: string;
      project_name: string;
      services: string;
      active: string;
      deployments: string;
    }>(
      `SELECT p.id::text AS project_id,
              p.name AS project_name,
              (SELECT count(*)::text FROM services s WHERE s.project_id = p.id) AS services,
              (SELECT count(*)::text FROM deployments d
                 JOIN services s2 ON s2.id = d.service_id
                WHERE s2.project_id = p.id AND d.status = 'active') AS active,
              (SELECT count(*)::text FROM deployments d
                 JOIN services s3 ON s3.id = d.service_id
                WHERE s3.project_id = p.id) AS deployments
         FROM projects p
        ORDER BY p.created_at DESC`
    );
    return {
      counts: {
        projects: Number(row.projects || 0),
        environments: Number(row.environments || 0),
        services: Number(row.services || 0),
        deployments: Number(row.deployments || 0),
        activeDeployments: Number(row.active_deployments || 0),
        volumes: Number(row.volumes || 0),
        domains: Number(row.domains || 0),
        variables: Number(row.variables || 0),
      },
      byStatus: byStatus.map((r) => ({ status: r.status, count: Number(r.n) })),
      projects: perProject.map((r) => ({
        id: r.project_id,
        name: r.project_name,
        services: Number(r.services),
        active: Number(r.active),
        deployments: Number(r.deployments),
      })),
      checkedAt: new Date().toISOString(),
    };
  });

  app.get('/api/observability', async () => {
    const services = await query<{
      id: string;
      name: string;
      project_id: string;
      project_name: string;
      environment_id: string;
      environment_name: string;
      status: string;
      container_id: string | null;
      memory_limit_cfg: number | null;
      cpu_limit_cfg: string | null;
    }>(
      `SELECT s.id::text AS id,
              s.name,
              p.id::text AS project_id,
              p.name AS project_name,
              e.id::text AS environment_id,
              e.name AS environment_name,
              s.memory_limit AS memory_limit_cfg,
              s.cpu_limit AS cpu_limit_cfg,
              COALESCE((
                SELECT d.status FROM deployments d
                 WHERE d.service_id = s.id AND d.environment_id = e.id
                 ORDER BY d.created_at DESC LIMIT 1
              ), 'idle') AS status,
              (SELECT d.container_id FROM deployments d
                WHERE d.service_id = s.id AND d.environment_id = e.id AND d.status = 'active'
                ORDER BY d.created_at DESC LIMIT 1) AS container_id
         FROM services s
         JOIN projects p ON p.id = s.project_id
         JOIN environments e ON e.project_id = s.project_id AND e.is_default = true
        ORDER BY p.name, s.name`
    ).catch(() => [] as any[]);

    const rows = await Promise.all(
      services.map(async (s) => {
        let cpu = 0;
        let mem = 0;
        let memLimit = s.memory_limit_cfg ? s.memory_limit_cfg * 1024 * 1024 : 0;
        let netRx = 0;
        let netTx = 0;
        let restarts = 0;
        if (s.container_id) {
          try {
            const c = docker.getContainer(s.container_id);
            const [stats, info] = await Promise.all([
              c.stats({ stream: false } as any),
              c.inspect(),
            ]);
            const st = computeContainerStats(stats);
            cpu = st.cpuPercent;
            mem = st.memoryBytes;
            if (!memLimit && st.memoryLimit) memLimit = st.memoryLimit;
            netRx = st.netRx;
            netTx = st.netTx;
            restarts = Number(info.RestartCount || 0);
          } catch {
            /* container gone */
          }
        }
        return {
          id: s.id,
          name: s.name,
          projectId: s.project_id,
          projectName: s.project_name,
          environmentId: s.environment_id,
          environmentName: s.environment_name,
          status: s.status,
          cpu,
          memUsed: mem,
          memLimit,
          cpuLimit: s.cpu_limit_cfg ? Number(s.cpu_limit_cfg) : null,
          netRx,
          netTx,
          restarts,
          running: Boolean(s.container_id),
        };
      })
    );

    const byStatus: Record<string, number> = {};
    for (const r of rows) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    return {
      services: rows,
      summary: {
        total: rows.length,
        running: rows.filter((r) => r.running).length,
        byStatus,
        cpuTotal: rows.reduce((a, r) => a + r.cpu, 0),
        memTotal: rows.reduce((a, r) => a + r.memUsed, 0),
      },
      checkedAt: new Date().toISOString(),
    };
  });

  app.get('/api/templates/catalog', async () => {
    const counts = await query<{ image: string; n: string }>(
      `SELECT image, count(*)::text AS n
         FROM services
        WHERE image IS NOT NULL
        GROUP BY image`
    ).catch(() => []);
    const used = new Map(counts.map((c) => [c.image, Number(c.n)]));
    return Object.values(TEMPLATES).map((t) => ({
      ...t,
      inUse: used.get(t.image) || 0,
    }));
  });

  // Global search across projects, services, domains, and templates.
  app.get('/api/search', async (req) => {
    const q = String((req.query as any)?.q || '').trim().toLowerCase();
    if (!q) return { projects: [], services: [], domains: [], templates: [] };
    const like = `%${q}%`;
    const [projects, services, domains] = await Promise.all([
      query('SELECT id, name FROM projects WHERE lower(name) LIKE $1 ORDER BY name ASC LIMIT 8', [like]),
      query(
        `SELECT s.id, s.name, s.project_id, p.name AS project_name, s.source_type, s.image
           FROM services s
           JOIN projects p ON p.id = s.project_id
          WHERE lower(s.name) LIKE $1 OR lower(COALESCE(s.image,'')) LIKE $1 OR lower(COALESCE(s.repo_url,'')) LIKE $1
          ORDER BY s.name ASC LIMIT 12`,
        [like]
      ),
      query(
        `SELECT d.id, d.host, d.service_id, d.environment_id, s.project_id, s.name AS service_name
           FROM domains d
           JOIN services s ON s.id = d.service_id
          WHERE lower(d.host) LIKE $1
          ORDER BY d.host ASC LIMIT 10`,
        [like]
      ),
    ]);
    const templates = Object.values(TEMPLATES)
      .filter(
        (t) =>
          t.label.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q)
      )
      .slice(0, 8);
    return { projects, services, domains, templates };
  });

  // System storage & Docker disk usage.
  app.get('/api/system/info', async () => {
    const [disk, dbSize] = await Promise.all([
      getSystemDiskUsage(),
      query(
        `SELECT pg_database_size(current_database())::bigint AS db_bytes,
                (SELECT count(*)::int FROM build_logs) AS build_log_rows,
                (SELECT count(*)::int FROM metrics_samples) AS metrics_rows`
      ).catch(() => [{ db_bytes: 0, build_log_rows: 0, metrics_rows: 0 }]),
    ]);
    const row = dbSize[0] || ({} as any);
    return {
      docker: disk,
      database: {
        bytes: Number(row.db_bytes || 0),
        buildLogRows: Number(row.build_log_rows || 0),
        metricsRows: Number(row.metrics_rows || 0),
      },
      checkedAt: new Date().toISOString(),
    };
  });

  // Safe prune of dangling & unused Docker images, build cache, old build logs (>10d), and old metrics (>24h).
  app.post('/api/system/prune', async (_req, reply) => {
    if (getActiveDeployCount() > 0) {
      return reply.code(409).send({
        error: `Cannot prune build cache while ${getActiveDeployCount()} deployment(s) are active.`,
      });
    }
    const dockerPrune = await pruneDockerJunk({ unusedAge: '0', includeBuildCache: true });
    const logRes = await query(
      `DELETE FROM build_logs WHERE created_at < now() - interval '10 days' RETURNING id`
    ).catch(() => []);
    const metRes = await query(
      `DELETE FROM metrics_samples WHERE created_at < now() - interval '24 hours' RETURNING id`
    ).catch(() => []);
    await recordAudit({
      action: 'system.prune',
      targetType: 'system',
      targetName: 'docker+db',
      detail: {
        imagesDeleted: dockerPrune.imagesDeleted,
        imagesReclaimedBytes: dockerPrune.imagesReclaimedBytes,
        buildCacheReclaimedBytes: dockerPrune.buildCacheReclaimedBytes,
        networksDeleted: dockerPrune.networksDeleted,
        buildLogsDeleted: logRes.length,
        metricsDeleted: metRes.length,
      },
    });
    return {
      ok: true,
      imagesDeleted: dockerPrune.imagesDeleted,
      imagesReclaimedBytes: dockerPrune.imagesReclaimedBytes,
      buildCacheReclaimedBytes: dockerPrune.buildCacheReclaimedBytes,
      networksDeleted: dockerPrune.networksDeleted,
      buildLogsDeleted: logRes.length,
      metricsDeleted: metRes.length,
    };
  });

  // Docker Doctor health score, live checks, system snapshot, warnings & recent repairs.
  app.get('/api/system/doctor', async () => {
    return getDoctorStatus();
  });

  // Trigger an immediate Docker Doctor scan + safe Docker-level repairs.
  app.post('/api/system/doctor/run', async () => {
    return runDockerDoctor('manual');
  });

  const VALID_DOCTOR_ACTIONS = new Set<DoctorActionType>([
    'scan',
    'prune_junk',
    'clean_temps',
    'clean_containers',
    'repair_networks',
    'unstick_deployments',
  ]);

  // Run a single targeted one-click repair action from the Dockyard Doctor UI.
  app.post('/api/system/doctor/action', async (req, reply) => {
    const body = (req.body || {}) as { action?: string };
    const action = String(body.action || '') as DoctorActionType;
    if (!VALID_DOCTOR_ACTIONS.has(action)) {
      return reply.code(400).send({
        error: `Invalid action. Allowed: ${Array.from(VALID_DOCTOR_ACTIONS).join(', ')}`,
      });
    }
    return runDoctorAction(action);
  });
}
