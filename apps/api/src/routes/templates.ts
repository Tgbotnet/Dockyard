import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { uniqueServiceName } from './services.js';
import { setVariable } from '../lib/vars.js';
import { ensureVolume } from '../lib/docker.js';
import { createDeployment } from '../lib/deploy.js';
import { randomPassword } from '../lib/crypto.js';
import { recordAudit } from '../lib/audit.js';

export interface TemplateDef {
  id: string;
  label: string;
  category: 'database' | 'app' | 'tool' | 'monitoring';
  description: string;
  image: string;
  port: number;
  mountPath?: string;
  checkType: 'tcp' | 'http' | 'none';
  publicNetworking: boolean;
  defaultName: string;
  icon: string;
  envKeys?: string[];
}

export const TEMPLATES: Record<string, TemplateDef> = {
  postgres: {
    id: 'postgres',
    label: 'PostgreSQL',
    category: 'database',
    description: 'Relational database (PostgreSQL 16) with persistent volume & generated credentials.',
    image: 'postgres:16-alpine',
    port: 5432,
    mountPath: '/var/lib/postgresql/data',
    checkType: 'tcp',
    publicNetworking: false,
    defaultName: 'postgres',
    icon: 'database',
    envKeys: ['DATABASE_URL', 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB'],
  },
  redis: {
    id: 'redis',
    label: 'Redis',
    category: 'database',
    description: 'In-memory key-value store & queue (Redis 7) with persistent AOF volume.',
    image: 'redis:7-alpine',
    port: 6379,
    mountPath: '/data',
    checkType: 'tcp',
    publicNetworking: false,
    defaultName: 'redis',
    icon: 'zap',
    envKeys: ['REDIS_URL', 'REDISHOST', 'REDISPORT'],
  },
  mysql: {
    id: 'mysql',
    label: 'MySQL',
    category: 'database',
    description: 'Relational database (MySQL 8) with root & user credentials provisioned.',
    image: 'mysql:8',
    port: 3306,
    mountPath: '/var/lib/mysql',
    checkType: 'tcp',
    publicNetworking: false,
    defaultName: 'mysql',
    icon: 'database',
    envKeys: ['MYSQL_URL', 'MYSQL_USER', 'MYSQL_PASSWORD', 'MYSQL_DATABASE'],
  },
  mongodb: {
    id: 'mongodb',
    label: 'MongoDB',
    category: 'database',
    description: 'Document database (MongoDB 7) with auth enabled and persistent storage.',
    image: 'mongo:7',
    port: 27017,
    mountPath: '/data/db',
    checkType: 'tcp',
    publicNetworking: false,
    defaultName: 'mongodb',
    icon: 'database',
    envKeys: ['MONGODB_URL', 'MONGO_INITDB_ROOT_USERNAME', 'MONGO_INITDB_ROOT_PASSWORD'],
  },
  adminer: {
    id: 'adminer',
    label: 'Adminer',
    category: 'tool',
    description: 'Lightweight web database manager for PostgreSQL, MySQL, and SQLite.',
    image: 'adminer:latest',
    port: 8080,
    checkType: 'http',
    publicNetworking: true,
    defaultName: 'adminer',
    icon: 'table',
  },
  mailpit: {
    id: 'mailpit',
    label: 'Mailpit',
    category: 'tool',
    description: 'Self-hosted SMTP testing server with modern web UI for catching emails.',
    image: 'axllent/mailpit:latest',
    port: 8025,
    checkType: 'http',
    publicNetworking: true,
    defaultName: 'mailpit',
    icon: 'mail',
  },
  uptimekuma: {
    id: 'uptimekuma',
    label: 'Uptime Kuma',
    category: 'monitoring',
    description: 'Fancy self-hosted uptime monitoring tool with alerts & status pages.',
    image: 'louislam/uptime-kuma:1',
    port: 3001,
    mountPath: '/app/data',
    checkType: 'http',
    publicNetworking: true,
    defaultName: 'uptime-kuma',
    icon: 'activity',
  },
  grafana: {
    id: 'grafana',
    label: 'Grafana',
    category: 'monitoring',
    description: 'Open-source observability dashboards and alerting platform.',
    image: 'grafana/grafana-oss:latest',
    port: 3000,
    mountPath: '/var/lib/grafana',
    checkType: 'http',
    publicNetworking: true,
    defaultName: 'grafana',
    icon: 'bar-chart',
    envKeys: ['GF_SECURITY_ADMIN_PASSWORD'],
  },
  n8n: {
    id: 'n8n',
    label: 'n8n',
    category: 'app',
    description: 'Workflow automation platform with visual node editor and webhooks.',
    image: 'docker.n8n.io/n8nio/n8n:latest',
    port: 5678,
    mountPath: '/home/node/.n8n',
    checkType: 'http',
    publicNetworking: true,
    defaultName: 'n8n',
    icon: 'workflow',
  },
  minio: {
    id: 'minio',
    label: 'MinIO',
    category: 'app',
    description: 'S3-compatible high-performance object storage with web console.',
    image: 'minio/minio:latest',
    port: 9001,
    mountPath: '/data',
    checkType: 'tcp',
    publicNetworking: true,
    defaultName: 'minio',
    icon: 'hard-drive',
    envKeys: ['MINIO_ROOT_USER', 'MINIO_ROOT_PASSWORD'],
  },
  nginx: {
    id: 'nginx',
    label: 'Nginx',
    category: 'app',
    description: 'Fast static web server and reverse proxy.',
    image: 'nginx:1.27-alpine',
    port: 80,
    checkType: 'http',
    publicNetworking: true,
    defaultName: 'nginx',
    icon: 'globe',
  },
  whoami: {
    id: 'whoami',
    label: 'Whoami',
    category: 'tool',
    description: 'Tiny HTTP service that echoes request headers, IP, and hostname.',
    image: 'traefik/whoami:latest',
    port: 80,
    checkType: 'http',
    publicNetworking: true,
    defaultName: 'whoami',
    icon: 'terminal',
  },
};

export async function templateRoutes(app: FastifyInstance) {
  app.get('/api/templates', async () =>
    Object.values(TEMPLATES).map((t) => ({
      id: t.id,
      label: t.label,
      category: t.category,
      description: t.description,
      image: t.image,
      port: t.port,
      mountPath: t.mountPath || null,
      envKeys: t.envKeys || [],
      publicNetworking: t.publicNetworking,
    }))
  );

  app.post('/api/projects/:id/templates', async (req, reply) => {
    const { id: projectId } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const type = String(body.type || '');
    const tpl = TEMPLATES[type];
    if (!tpl) return reply.code(400).send({ error: 'Unknown template type' });
    const project = await queryOne('SELECT * FROM projects WHERE id = $1', [projectId]);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const env =
      (body.environmentId &&
        (await queryOne('SELECT * FROM environments WHERE id = $1 AND project_id = $2', [
          body.environmentId,
          projectId,
        ]))) ||
      (await queryOne('SELECT * FROM environments WHERE project_id = $1 AND is_default = true', [projectId]));
    if (!env) return reply.code(404).send({ error: 'Environment not found' });

    const name = await uniqueServiceName(projectId, body.name || tpl.defaultName);

    const startCommand =
      type === 'minio' ? 'minio server /data --console-address ":9001"' : null;

    let posX = Number(body.posX ?? 0) || 0;
    let posY = Number(body.posY ?? 0) || 0;
    const existingPos = await query<{ pos_x: number; pos_y: number }>(
      'SELECT pos_x, pos_y FROM services WHERE project_id = $1',
      [projectId]
    );
    const collides = (x: number, y: number) =>
      existingPos.some((p) => Math.abs(p.pos_x - x) < 120 && Math.abs(p.pos_y - y) < 80);
    if (existingPos.length > 0 && collides(posX, posY)) {
      for (let i = 0; i < 100; i++) {
        const cx = (i % 3) * 330;
        const cy = Math.floor(i / 3) * 190;
        if (!collides(cx, cy)) {
          posX = cx;
          posY = cy;
          break;
        }
      }
    }

    const service = await queryOne(
      `INSERT INTO services
        (project_id, name, source_type, image, start_command, port, healthcheck_path, check_type,
         public_networking, auto_deploy, pos_x, pos_y)
       VALUES ($1,$2,'image',$3,$4,$5,'/',$6,$7,false,$8,$9) RETURNING *`,
      [
        projectId,
        name,
        tpl.image,
        startCommand,
        tpl.port,
        tpl.checkType,
        tpl.publicNetworking,
        posX,
        posY,
      ]
    );

    if (tpl.mountPath) {
      const dockerName = `railclone-${env.id.slice(0, 8)}-${service.id.slice(0, 8)}-data`;
      await ensureVolume(dockerName);
      await query(
        `INSERT INTO volumes (service_id, environment_id, name, docker_name, mount_path)
         VALUES ($1,$2,'data',$3,$4)`,
        [service.id, env.id, dockerName, tpl.mountPath]
      );
    }

    const internal = `${name}.railway.internal`;
    const vars: Record<string, string> = {};
    let summary = '';

    if (type === 'postgres') {
      const pw = randomPassword();
      vars.POSTGRES_USER = 'railway';
      vars.POSTGRES_PASSWORD = pw;
      vars.POSTGRES_DB = 'railway';
      vars.PGHOST = internal;
      vars.PGPORT = '5432';
      vars.PGUSER = 'railway';
      vars.PGPASSWORD = pw;
      vars.PGDATABASE = 'railway';
      vars.DATABASE_URL = `postgresql://railway:${pw}@${internal}:5432/railway`;
      summary = `postgresql://railway:<password>@${internal}:5432/railway`;
    } else if (type === 'redis') {
      vars.REDISHOST = internal;
      vars.REDISPORT = '6379';
      vars.REDIS_URL = `redis://${internal}:6379`;
      summary = vars.REDIS_URL;
    } else if (type === 'mysql') {
      const pw = randomPassword();
      const rootPw = randomPassword();
      vars.MYSQL_ROOT_PASSWORD = rootPw;
      vars.MYSQL_DATABASE = 'railway';
      vars.MYSQL_USER = 'railway';
      vars.MYSQL_PASSWORD = pw;
      vars.MYSQLHOST = internal;
      vars.MYSQLPORT = '3306';
      vars.MYSQL_URL = `mysql://railway:${pw}@${internal}:3306/railway`;
      summary = `mysql://railway:<password>@${internal}:3306/railway`;
    } else if (type === 'mongodb') {
      const user = 'railway';
      const pw = randomPassword();
      vars.MONGO_INITDB_ROOT_USERNAME = user;
      vars.MONGO_INITDB_ROOT_PASSWORD = pw;
      vars.MONGOHOST = internal;
      vars.MONGOPORT = '27017';
      vars.MONGODB_URL = `mongodb://${user}:${pw}@${internal}:27017/?authSource=admin`;
      summary = `mongodb://${user}:<password>@${internal}:27017/?authSource=admin`;
    } else if (type === 'grafana') {
      vars.GF_SECURITY_ADMIN_PASSWORD = randomPassword();
    } else if (type === 'minio') {
      vars.MINIO_ROOT_USER = 'dockyard';
      vars.MINIO_ROOT_PASSWORD = randomPassword();
    }

    for (const [k, v] of Object.entries(vars)) {
      await setVariable(env.id, service.id, k, v);
    }

    const deployment = await createDeployment({ serviceId: service.id, environmentId: env.id });
    await recordAudit({
      action: 'template.deploy',
      targetType: 'service',
      targetId: service.id,
      targetName: service.name,
      projectId,
      environmentId: env.id,
      detail: { template: tpl.id },
    });
    return reply.code(201).send({
      service,
      deployment,
      template: tpl.id,
      connectionSummary: summary,
      internalHost: internal,
      environmentId: env.id,
    });
  });
}
