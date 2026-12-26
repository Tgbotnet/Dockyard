import type { FastifyInstance } from 'fastify';
import { query } from '../db.js';
import { docker } from '../lib/docker.js';
import { TEMPLATES } from './templates.js';

/**
 * Cross-project surfaces that Railway exposes and this app did not:
 *   /api/activity     - one merged feed of deployments and logins
 *   /api/usage        - workspace-wide counts and resource totals
 *   /api/observability- environment-level service health rollup
 *   /api/templates/catalog - templates with deployment metadata
 */
export async function insightRoutes(app: FastifyInstance) {
  app.get('/api/activity', async (req) => {
    const limit = Math.min(200, Math.max(1, Number((req.query as any)?.limit || 50)));
    const rows = await query<{
      id: string;
      kind: string;
      at: string;
      project_id: string | null;
      project_name: string | null;
      service_id: string | null;
      service_name: string | null;
      environment_name: string | null;
      status: string | null;
      detail: string | null;
    }>(
      `SELECT d.id::text AS id,
              'deployment'::text AS kind,
              COALESCE(d.finished_at, d.started_at, d.created_at) AS at,
              p.id::text AS project_id,
              p.name AS project_name,
              s.id::text AS service_id,
              s.name AS service_name,
              e.name AS environment_name,
              d.status AS status,
              COALESCE(d.commit_message, d.error, d.image_tag) AS detail
         FROM deployments d
         JOIN services s ON s.id = d.service_id
         JOIN projects p ON p.id = s.project_id
         JOIN environments e ON e.id = d.environment_id
        ORDER BY at DESC
        LIMIT $1`,
      [limit]
    ).catch(() => []);
    return rows;
  });

  app.get('/api/usage', async () => {
    const counts = await query<{
      projects: string;
      environments: string;
      services: string;
      deployments: string;
      active_deployments: string;
      volumes: string;
      domains: string;
      variables: string;
    }>(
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
    }>(
      `SELECT s.id::text AS id,
              s.name,
              p.id::text AS project_id,
              p.name AS project_name,
              e.id::text AS environment_id,
              e.name AS environment_name,
              COALESCE((
                SELECT d.status FROM deployments d
                 WHERE d.service_id = s.id AND d.environment_id = e.id AND d.status = 'active'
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

    const rows = [] as any[];
    for (const s of services) {
      let cpu = 0;
      let mem = 0;
      let restarts = 0;
      if (s.container_id) {
        try {
          const c = docker.getContainer(s.container_id);
          const stats: any = await c.stats({ stream: false } as any);
          const info = await c.inspect();
          cpu = cpuPercent(stats);
          mem = Number(stats.memory_stats?.usage || 0);
          restarts = Number(info.RestartCount || 0);
        } catch {
          /* container gone */
        }
      }
      rows.push({
        id: s.id,
        name: s.name,
        projectId: s.project_id,
        projectName: s.project_name,
        environmentId: s.environment_id,
        environmentName: s.environment_name,
        status: s.status,
        cpu,
        memUsed: mem,
        restarts,
        running: Boolean(s.container_id),
      });
    }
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
}

function cpuPercent(stats: any): number {
  const cpuDelta =
    (stats.cpu_stats?.cpu_usage?.total_usage || 0) -
    (stats.precpu_stats?.cpu_usage?.total_usage || 0);
  const sysDelta =
    (stats.cpu_stats?.system_cpu_usage || 0) - (stats.precpu_stats?.system_cpu_usage || 0);
  const online = stats.cpu_stats?.online_cpus || 1;
  if (sysDelta > 0 && cpuDelta > 0) return (cpuDelta / sysDelta) * online * 100;
  return 0;
}
