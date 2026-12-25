import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { uniqueServiceName } from './services.js';
import { setVariable } from '../lib/vars.js';
import { ensureVolume } from '../lib/docker.js';
import { createDeployment } from '../lib/deploy.js';
import { randomPassword } from '../lib/crypto.js';

export const TEMPLATES = {
  postgres: {
    id: 'postgres',
    label: 'PostgreSQL',
    description: 'Relational database (PostgreSQL 16)',
    image: 'postgres:16-alpine',
    port: 5432,
    mountPath: '/var/lib/postgresql/data',
    defaultName: 'postgres',
    icon: 'database',
  },
  redis: {
    id: 'redis',
    label: 'Redis',
    description: 'In-memory key-value store (Redis 7)',
    image: 'redis:7-alpine',
    port: 6379,
    mountPath: '/data',
    defaultName: 'redis',
    icon: 'zap',
  },
  mysql: {
    id: 'mysql',
    label: 'MySQL',
    description: 'Relational database (MySQL 8)',
    image: 'mysql:8',
    port: 3306,
    mountPath: '/var/lib/mysql',
    defaultName: 'mysql',
    icon: 'database',
  },
  mongodb: {
    id: 'mongodb',
    label: 'MongoDB',
    description: 'Document database (MongoDB 7)',
    image: 'mongo:7',
    port: 27017,
    mountPath: '/data/db',
    defaultName: 'mongodb',
    icon: 'database',
  },
} as const;

type TemplateId = keyof typeof TEMPLATES;

export async function templateRoutes(app: FastifyInstance) {
  app.get('/api/templates', async () =>
    Object.values(TEMPLATES).map((t) => ({
      id: t.id,
      label: t.label,
      description: t.description,
      image: t.image,
      port: t.port,
    }))
  );

  app.post('/api/projects/:id/templates', async (req, reply) => {
    const { id: projectId } = req.params as { id: string };
    const body = (req.body || {}) as any;
    const type = body.type as TemplateId;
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

    const service = await queryOne(
      `INSERT INTO services
        (project_id, name, source_type, image, port, healthcheck_path, check_type,
         public_networking, auto_deploy, pos_x, pos_y)
       VALUES ($1,$2,'image',$3,$4,'/', 'tcp', false, false, $5, $6) RETURNING *`,
      [projectId, name, tpl.image, tpl.port, Number(body.posX ?? 0) || 0, Number(body.posY ?? 0) || 0]
    );

    // Persistent volume for the database data directory.
    const dockerName = `railclone-${env.id.slice(0, 8)}-${service.id.slice(0, 8)}-data`;
    await ensureVolume(dockerName);
    await query(
      `INSERT INTO volumes (service_id, environment_id, name, docker_name, mount_path)
       VALUES ($1,$2,'data',$3,$4)`,
      [service.id, env.id, dockerName, tpl.mountPath]
    );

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
      vars.RAILWAY_REDIS_URL = vars.REDIS_URL;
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
    }
    for (const [k, v] of Object.entries(vars)) {
      await setVariable(env.id, service.id, k, v);
    }
    // Reserved-prefix keys are filtered out by the variables API; remove the accidental one.
    if (type === 'redis' && vars.RAILWAY_REDIS_URL) {
      await query('DELETE FROM variables WHERE environment_id = $1 AND service_id = $2 AND key = $3', [
        env.id,
        service.id,
        'RAILWAY_REDIS_URL',
      ]);
    }

    const deployment = await createDeployment({ serviceId: service.id, environmentId: env.id });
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
