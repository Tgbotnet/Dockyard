import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import tarFs from 'tar-fs';
import { Queue } from 'bullmq';
import { config } from '../config.js';
import { query, queryOne, pool } from '../db.js';
import {
  docker,
  startContainer,
  removeServiceContainers,
  detectImagePort,
  pullImage,
  getTraefikRouterNames,
  removeContainerById,
  stopContainerById,
} from './docker.js';
import { publish, CHANNELS, newRedis } from './redis.js';
import {
  ServiceRow,
  EnvRow,
  ProjectRow,
  getDomainsByService,
  resolveServiceEnv,
  detectPort,
  generatedHost,
} from './vars.js';
import { normalizeName } from '@railclone/shared';

export type LogFn = (line: string) => Promise<void> | void;

let queue: Queue | null = null;

export function getDeployQueue(): Queue {
  if (!queue) {
    queue = new Queue('deploy', {
      connection: newRedis(),
      defaultJobOptions: {
        removeOnComplete: 200,
        removeOnFail: 500,
        attempts: 1,
      },
    });
  }
  return queue;
}

export async function enqueueDeploy(deploymentId: string, skipBuild = false) {
  const q = getDeployQueue();
  await q.add('deploy', { deploymentId, skipBuild }, { jobId: deploymentId });
}

export async function createDeployment(opts: {
  serviceId: string;
  environmentId: string;
  imageTag?: string | null;
  skipBuild?: boolean;
}) {
  const row = await queryOne(
    `INSERT INTO deployments (service_id, environment_id, status, image_tag)
     VALUES ($1, $2, 'queued', $3) RETURNING *`,
    [opts.serviceId, opts.environmentId, opts.imageTag ?? null]
  );
  await enqueueDeploy(row.id, Boolean(opts.skipBuild));
  await publish(CHANNELS.envEvents(opts.environmentId), JSON.stringify({ type: 'deployment' }));
  return row;
}

async function setStatus(deploymentId: string, status: string, extra: Record<string, any> = {}) {
  const sets = ['status = $2'];
  const params: any[] = [deploymentId, status];
  let i = 3;
  for (const [k, v] of Object.entries(extra)) {
    sets.push(`${k} = $${i++}`);
    params.push(v);
  }
  await query(`UPDATE deployments SET ${sets.join(', ')} WHERE id = $1`, params);
}

function makeLogger(deploymentId: string): LogFn {
  const channel = CHANNELS.buildLogs(deploymentId);
  return async (line: string) => {
    const text = String(line).split(/\r?\n/).filter((l) => l.length > 0);
    for (const l of text) {
      const ts = new Date().toISOString();
      try {
        await query('INSERT INTO build_logs (deployment_id, message) VALUES ($1, $2)', [
          deploymentId,
          l,
        ]);
      } catch {
        /* ignore log persistence errors */
      }
      void publish(channel, JSON.stringify({ ts, line: l }));
    }
  };
}

function runStreaming(
  cmd: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; log: LogFn }
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env || process.env });
    let buffer = '';
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString();
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop() || '';
      for (const line of parts) if (line.trim().length > 0) void opts.log(line);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => reject(new Error(`Failed to start ${cmd}: ${err.message}`)));
    child.on('close', (code) => {
      if (buffer.trim()) void opts.log(buffer);
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}`));
    });
  });
}

function cloneUrl(repoUrl: string): string {
  if (
    config.githubToken &&
    /^https:\/\/github\.com\//i.test(repoUrl) &&
    !repoUrl.includes('@')
  ) {
    return repoUrl.replace('https://', `https://x-access-token:${config.githubToken}@`);
  }
  return repoUrl;
}

async function cloneRepo(
  service: ServiceRow,
  dir: string,
  log: LogFn
): Promise<{ sha: string; message: string }> {
  await log(`Cloning ${service.repo_url} (branch ${service.branch || 'default'}) ...`);
  const args = ['clone', '--depth', '1'];
  if (service.branch) args.push('--branch', service.branch);
  args.push(cloneUrl(service.repo_url!), dir);
  await runStreaming('git', args, { log });
  let sha = '';
  let message = '';
  try {
    sha = (
      await fs.readFile(path.join(dir, '.git', 'refs', 'heads', service.branch || 'main'), 'utf8')
    ).trim();
  } catch {
    /* fallthrough to git command */
  }
  try {
    const out: string[] = [];
    await runStreaming('git', ['-C', dir, 'log', '-1', '--pretty=%H%n%s'], {
      log: (l) => {
        out.push(l);
      },
    });
    if (out[0]) sha = out[0].trim();
    if (out[1]) message = out[1].trim();
  } catch {
    /* ignore */
  }
  if (sha) await log(`Commit ${sha.slice(0, 7)}${message ? ` — ${message}` : ''}`);
  return { sha, message };
}

async function buildDockerfile(
  dir: string,
  tag: string,
  dockerfile: string,
  log: LogFn
): Promise<void> {
  await log(`Building Dockerfile ${dockerfile} -> ${tag}`);
  const tar = tarFs.pack(dir, {
    ignore: (name: string) => /(^|\/)(\.git|node_modules|\.next|dist)(\/|$)/.test(name),
  });
  const stream = await docker.buildImage(tar as any, {
    t: tag,
    dockerfile,
    rm: true,
    pull: false,
  });
  await new Promise<void>((resolve, reject) => {
    docker.modem.followProgress(
      stream,
      (err: any, output: any[]) => {
        if (err) return reject(err);
        const failure = (output || []).find((o) => o?.error);
        if (failure) return reject(new Error(failure.error));
        resolve();
      },
      (event: any) => {
        if (event?.stream) {
          for (const line of String(event.stream).split(/\r?\n/)) {
            if (line.trim()) void log(line.replace(/\x1b\[[0-9;]*m/g, ''));
          }
        } else if (event?.error) {
          void log(String(event.error));
        } else if (event?.status) {
          void log(
            `${event.status}${event.id ? ` ${event.id}` : ''}${event.progress ? ` ${event.progress}` : ''}`
          );
        }
      }
    );
  });
  await log('Docker image built.');
}

/**
 * Built-in zero-config Dockerfile generator. Used when Nixpacks is unavailable or fails
 * (for example in nested/restricted Docker sandboxes where the Nix store cannot be executed).
 */
async function generateAutoDockerfile(dir: string): Promise<{ stack: string; dockerfile: string } | null> {
  const exists = async (name: string) => {
    try {
      await fs.access(path.join(dir, name));
      return true;
    } catch {
      return false;
    }
  };
  const pkgPath = path.join(dir, 'package.json');
  if (await exists('package.json')) {
    let pkg: any = {};
    try {
      pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
    } catch {
      /* ignore malformed package.json */
    }
    const scripts = pkg.scripts || {};
    let entry: string | null = null;
    for (const f of ['index.js', 'server.js', 'app.js', 'main.js', 'index.mjs', 'server.mjs']) {
      if (await exists(f)) {
        entry = f;
        break;
      }
    }
    let cmd: string;
    if (scripts.start) cmd = '["sh","-c","npm start"]';
    else if (entry) cmd = JSON.stringify(['node', entry]);
    else cmd = '["sh","-c","node index.js"]';
    const buildStep = scripts.build ? ' && npm run build' : '';
    const install = (await exists('package-lock.json'))
      ? 'RUN npm ci --no-audit --no-fund'
      : 'RUN npm install --no-audit --no-fund';
    return {
      stack: 'node',
      dockerfile: `FROM node:20-alpine
WORKDIR /app
COPY . .
${install}${buildStep}
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ${cmd}
`,
    };
  }
  if ((await exists('requirements.txt')) || (await exists('main.py')) || (await exists('app.py'))) {
    const hasReq = await exists('requirements.txt');
    const entry = (await exists('app.py')) ? 'app.py' : 'main.py';
    return {
      stack: 'python',
      dockerfile: `FROM python:3.12-slim
WORKDIR /app
COPY . .
${hasReq ? 'RUN pip install --no-cache-dir -r requirements.txt' : ''}
ENV PORT=3000
EXPOSE 3000
CMD ["python", "${entry}"]
`,
    };
  }
  if (await exists('go.mod')) {
    const files = await fs.readdir(dir);
    const mainGo = files.includes('main.go') ? '.' : './cmd/server';
    return {
      stack: 'go',
      dockerfile: `FROM golang:1.22-alpine AS build
WORKDIR /src
COPY . .
RUN go build -o /out/server ${mainGo}
FROM alpine:3.20
WORKDIR /app
COPY --from=build /out/server /app/server
ENV PORT=3000
EXPOSE 3000
CMD ["/app/server"]
`,
    };
  }
  if (await exists('index.html')) {
    return {
      stack: 'static',
      dockerfile: `FROM nginx:1.27-alpine
COPY . /usr/share/nginx/html
RUN sed -i 's/listen       80;/listen 3000;/' /etc/nginx/conf.d/default.conf
EXPOSE 3000
`,
    };
  }
  return null;
}

async function autoBuild(dir: string, tag: string, service: ServiceRow, log: LogFn): Promise<void> {
  const nixpacksDisabled = process.env.NIXPACKS_DISABLE === '1';
  if (!nixpacksDisabled) {
    try {
      await buildNixpacks(dir, tag, service, log);
      return;
    } catch (err: any) {
      const first = String(err?.message || err).split('\n')[0];
      await log(`Nixpacks build failed: ${first}`);
    }
  }
  const auto = await generateAutoDockerfile(dir);
  if (!auto) {
    throw new Error('Nixpacks build failed and no zero-config stack (Node, Python, Go, static) was detected');
  }
  await log(`Falling back to built-in zero-config builder (stack: ${auto.stack})`);
  await fs.writeFile(path.join(dir, '.railclone.Dockerfile'), auto.dockerfile, 'utf8');
  await buildDockerfile(dir, tag, '.railclone.Dockerfile', log);
}

async function buildNixpacks(
  dir: string,
  tag: string,
  service: ServiceRow,
  log: LogFn
): Promise<void> {
  await log(`No Dockerfile found — building with Nixpacks -> ${tag}`);
  const env: NodeJS.ProcessEnv = { ...process.env, NIXPACKS_NO_CACHE: process.env.NIXPACKS_NO_CACHE || '1' };
  if (service.start_command) env.NIXPACKS_START_CMD = service.start_command;
  if (service.build_command) env.NIXPACKS_BUILD_CMD = service.build_command;
  await runStreaming('nixpacks', ['build', dir, '--name', tag], { log, env });
  await log('Nixpacks image built.');
}

export async function performDeploy(
  deploymentId: string,
  skipBuild: boolean
): Promise<{ ok: boolean; error?: string }> {
  const log = makeLogger(deploymentId);
  const dep = await queryOne('SELECT * FROM deployments WHERE id = $1', [deploymentId]);
  if (!dep) return { ok: false, error: 'Deployment not found' };

  const service = await queryOne<ServiceRow>('SELECT * FROM services WHERE id = $1', [
    dep.service_id,
  ]);
  const environment = await queryOne<EnvRow>('SELECT * FROM environments WHERE id = $1', [
    dep.environment_id,
  ]);
  const project = await queryOne<ProjectRow>('SELECT * FROM projects WHERE id = $1', [
    service?.project_id,
  ]);

  const broadcast = async (status: string) => {
    await publish(
      CHANNELS.envEvents(dep.environment_id),
      JSON.stringify({ type: 'deployment', serviceId: dep.service_id, status, deploymentId })
    );
  };

  if (!service || !environment || !project) {
    await setStatus(deploymentId, 'failed', {
      error: 'Service, environment, or project missing',
      finished_at: new Date(),
    });
    return { ok: false, error: 'Service, environment, or project missing' };
  }

  let buildDir: string | null = null;

  try {
    // A deployment that was already superseded (or deleted) must not be revived by
    // a re-delivered queue job. Obsolete jobs can be replayed after a worker
    // restart; without this check they start a container again and take over from
    // the newer deployment.
    const newer = await queryOne(
      `SELECT id FROM deployments
        WHERE service_id = $1 AND environment_id = $2 AND id <> $3
          AND created_at > $4
          AND status IN ('queued','building','deploying','active')
        ORDER BY created_at DESC LIMIT 1`,
      [service.id, environment.id, deploymentId, dep.created_at]
    );
    if (newer) {
      await setStatus(deploymentId, 'stopped', { finished_at: new Date() });
      await log(`Skipped: deployment ${newer.id.slice(0, 8)} is newer and has taken over`);
      await broadcast('stopped');
      return { ok: false, error: 'superseded by a newer deployment' };
    }

    await setStatus(deploymentId, service.source_type === 'repo' && !skipBuild ? 'building' : 'deploying', {
      started_at: new Date(),
    });
    await broadcast(service.source_type === 'repo' && !skipBuild ? 'building' : 'deploying');

    let imageTag: string | null = dep.image_tag || null;

    if (service.source_type === 'repo' && !skipBuild) {
      const shortId = deploymentId.slice(0, 12).toLowerCase();
      imageTag = `railclone/${normalizeName(service.name)}:${shortId}`;
      buildDir = path.join(config.buildDir, deploymentId);
      await fs.rm(buildDir, { recursive: true, force: true });
      await fs.mkdir(buildDir, { recursive: true });

      if (!service.repo_url) throw new Error('No repository URL configured');
      const commit = await cloneRepo(service, buildDir, log);
      await query('UPDATE deployments SET commit_sha = $2, commit_message = $3 WHERE id = $1', [
        deploymentId,
        commit.sha || null,
        commit.message || null,
      ]);

      let dockerfile: string | null = service.dockerfile_path?.trim() || null;
      if (!dockerfile) {
        for (const candidate of ['Dockerfile', 'dockerfile']) {
          try {
            await fs.access(path.join(buildDir, candidate));
            dockerfile = candidate;
            break;
          } catch {
            /* keep looking */
          }
        }
      }

      if (dockerfile) {
        await buildDockerfile(buildDir, imageTag, dockerfile, log);
      } else {
        await autoBuild(buildDir, imageTag, service, log);
      }
      await query('UPDATE deployments SET image_tag = $2 WHERE id = $1', [deploymentId, imageTag]);
    } else if (service.source_type === 'image' || !imageTag) {
      imageTag = imageTag || service.image;
      if (!imageTag) throw new Error('No image configured');
      await query('UPDATE deployments SET image_tag = $2 WHERE id = $1', [deploymentId, imageTag]);
      if (skipBuild) {
        await docker.getImage(imageTag).inspect().catch(() => {
          throw new Error(`Image ${imageTag} is not available locally`);
        });
      } else {
        await log(`Pulling image ${imageTag} ...`);
        await pullImage(imageTag, log);
      }
    } else {
      // rollback / skipBuild for a repo service: the previous image tag must exist locally
      await docker.getImage(imageTag).inspect().catch(() => {
        throw new Error(`Image ${imageTag} is no longer available locally`);
      });
      await log(`Redeploying existing image ${imageTag}`);
    }

    if (!imageTag) throw new Error('No image tag produced');

    const imagePort = await detectImagePort(imageTag);
    const port = detectPort(service, imagePort);

    // Environment: every service in the project, ports, domains for this environment.
    const allServices = await query<ServiceRow>(
      'SELECT * FROM services WHERE project_id = $1 ORDER BY created_at ASC',
      [project.id]
    );
    const ports = new Map<string, number>();
    for (const s of allServices) {
      if (s.id === service.id) {
        ports.set(s.id, port);
      } else if (s.port && s.port > 0) {
        ports.set(s.id, s.port);
      } else {
        const p = await detectImagePort(s.image || '');
        ports.set(s.id, detectPort(s, p));
      }
    }
    const hostPorts = new Map<string, number | null>();
    for (const s of allServices) hostPorts.set(s.id, s.host_port ?? null);

    // Auto-generate a public domain the first time a public service deploys.
    const domainsByService = await getDomainsByService(environment.id);
    if (service.public_networking && (domainsByService.get(service.id) || []).length === 0) {
      let host = generatedHost(service.name, environment.name);
      let clash = await queryOne('SELECT 1 FROM domains WHERE host = $1', [host]);
      for (let attempt = 0; clash && attempt < 5; attempt++) {
        const suffix = deploymentId.replace(/-/g, '').slice(attempt * 4, attempt * 4 + 4);
        host = `${normalizeName(service.name)}-${suffix}.${config.publicBaseDomain}`;
        clash = await queryOne('SELECT 1 FROM domains WHERE host = $1', [host]);
      }
      await query(
        'INSERT INTO domains (service_id, environment_id, host, is_generated) VALUES ($1, $2, $3, true) ON CONFLICT DO NOTHING',
        [service.id, environment.id, host]
      );
      domainsByService.set(service.id, [host]);
    }
    let resolvedEnv: Record<string, string>;
    try {
      resolvedEnv = await resolveServiceEnv({
        service,
        environment,
        project,
        services: allServices,
        domainsByService,
        ports,
        hostPorts,
      });
    } catch (err: any) {
      throw new Error(`Variable resolution failed: ${err.message}`);
    }

    // Built-in env values.
    // The routing/health-check port is the source of truth: a service variable
    // called PORT must not move the app off the port the platform publishes and
    // probes. Overriding it here is what makes the health gate and Traefik agree.
    if (resolvedEnv.PORT && resolvedEnv.PORT !== String(port)) {
      await log(
        `Service variable PORT=${resolvedEnv.PORT} overridden with the service port ${port}`
      );
    }
    resolvedEnv.PORT = String(port);
    resolvedEnv.RAILWAY_ENVIRONMENT = environment.name;
    resolvedEnv.RAILWAY_ENVIRONMENT_NAME = environment.name;
    resolvedEnv.RAILWAY_PROJECT_NAME = project.name;
    resolvedEnv.RAILWAY_SERVICE_NAME = service.name;
    resolvedEnv.RAILWAY_PRIVATE_DOMAIN = `${normalizeName(service.name)}.railway.internal`;
    resolvedEnv.RAILWAY_DEPLOYMENT_ID = deploymentId;

    const volumes = await query<{ docker_name: string; mount_path: string }>(
      'SELECT docker_name, mount_path FROM volumes WHERE service_id = $1 AND environment_id = $2',
      [service.id, environment.id]
    );
    const domains = domainsByService.get(service.id) || [];

    await setStatus(deploymentId, 'deploying');
    await broadcast('deploying');
    await log(
      `Deploying ${imageTag} — public networking ${service.public_networking ? 'on' : 'off'}, port ${port}`
    );
    if (domains.length) await log(`Routes: ${domains.join(', ')}`);

    // Only one deployment of a service may run at a time. The previous container
    // is stopped before the new one starts: two instances of the same service
    // share the same port, the same Traefik router and — for apps that register
    // an external endpoint or tunnel — the same remote resource, so running both
    // makes the new one crash-loop instead of taking over.
    const previous = await query(
      `SELECT id, container_id FROM deployments
        WHERE service_id = $1 AND environment_id = $2 AND status = 'active' AND id <> $3`,
      [service.id, environment.id, deploymentId]
    );
    for (const prev of previous) {
      if (prev.container_id) await stopContainerById(prev.container_id);
    }
    if (previous.length > 0) await log('Stopped the previous active deployment');

    let started: Awaited<ReturnType<typeof startContainer>>;
    try {
      started = await startContainer(
      {
        projectId: project.id,
        serviceId: service.id,
        environmentId: environment.id,
        deploymentId,
        serviceName: normalizeName(service.name),
        image: imageTag,
        env: resolvedEnv,
        port,
        publicNetworking: service.public_networking,
        checkType: service.check_type,
        healthcheckPath: service.healthcheck_path || '/',
        cpuLimit: service.cpu_limit ? Number(service.cpu_limit) : null,
        memoryLimitMb: service.memory_limit,
        volumes: volumes.map((v) => ({ dockerName: v.docker_name, mountPath: v.mount_path })),
        domains,
      },
        log,
        90000
      );
    } catch (err) {
      // The new deployment failed after the old one was stopped. Put the old
      // container back so the service is not left down by a failed deploy.
      for (const prev of previous) {
        if (!prev.container_id) continue;
        try {
          await docker.getContainer(prev.container_id).start();
          await log('Deployment failed — restored the previous active deployment');
        } catch {
          /* previous container is gone; nothing to restore */
        }
      }
      throw err;
    }

    // The new container is healthy: remove the containers it replaced (by their
    // own container ids, never by service label, so a concurrent deployment is
    // not killed by mistake) and activate this deployment in one transaction, so
    // there is never a moment with two active rows or none.
    for (const prev of previous) {
      if (prev.container_id && prev.container_id !== started.containerId) {
        await removeContainerById(prev.container_id);
      }
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE deployments SET status = 'stopped', finished_at = now()
          WHERE service_id = $1 AND environment_id = $2 AND status = 'active' AND id <> $3`,
        [service.id, environment.id, deploymentId]
      );
      await client.query(
        `UPDATE deployments SET status = 'active', container_id = $2, container_name = $3,
                finished_at = now(), error = NULL
          WHERE id = $1`,
        [deploymentId, started.containerId, started.containerName]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    if (started.hostPort) {
      await query('UPDATE services SET host_port = $2 WHERE id = $1', [
        service.id,
        started.hostPort,
      ]);
      await log(`External TCP port: ${started.hostPort}`);
    }

    await broadcast('active');
    await log(`Deployment active. Container: ${started.containerName}`);
    return { ok: true };
  } catch (err: any) {
    const message = err?.message ? String(err.message) : String(err);
    await log(`ERROR: ${message}`);
    await setStatus(deploymentId, 'failed', {
      error: message,
      finished_at: new Date(),
    });
    await broadcast('failed');
    return { ok: false, error: message };
  } finally {
    if (buildDir) {
      await fs.rm(buildDir, { recursive: true, force: true }).catch(() => {});
    }
    void getTraefikRouterNames;
  }
}

/** Stop the active deployment(s) of a service in an environment. */
export async function stopService(serviceId: string, environmentId: string): Promise<boolean> {
  const active = await query(
    `SELECT id, container_id FROM deployments
      WHERE service_id = $1 AND environment_id = $2 AND status = 'active'`,
    [serviceId, environmentId]
  );
  if (active.length === 0) return false;
  const removed = await removeServiceContainers(serviceId, environmentId);
  await query(
    `UPDATE deployments SET status = 'stopped', finished_at = now()
      WHERE service_id = $1 AND environment_id = $2 AND status = 'active'`,
    [serviceId, environmentId]
  );
  await publish(CHANNELS.envEvents(environmentId), JSON.stringify({ type: 'deployment', serviceId, status: 'stopped' }));
  return removed > 0 || active.length > 0;
}

/** Restart the active container in place (or redeploy its image when the container is gone). */
export async function restartService(serviceId: string, environmentId: string): Promise<'restarted' | 'redeployed' | 'none'> {
  const active = await queryOne(
    `SELECT * FROM deployments
      WHERE service_id = $1 AND environment_id = $2 AND status = 'active'
      ORDER BY created_at DESC LIMIT 1`,
    [serviceId, environmentId]
  );
  if (active?.container_id) {
    try {
      await docker.getContainer(active.container_id).restart({ t: 10 });
      await publish(CHANNELS.envEvents(environmentId), JSON.stringify({ type: 'deployment', serviceId, status: 'active' }));
      return 'restarted';
    } catch {
      /* container gone; fall through to redeploy */
    }
  }
  const latest = await queryOne(
    `SELECT image_tag FROM deployments
      WHERE service_id = $1 AND environment_id = $2 AND image_tag IS NOT NULL
      ORDER BY created_at DESC LIMIT 1`,
    [serviceId, environmentId]
  );
  if (!latest?.image_tag) return 'none';
  await createDeployment({ serviceId, environmentId, imageTag: latest.image_tag, skipBuild: true });
  return 'redeployed';
}

export async function rollbackTo(deploymentId: string) {
  const target = await queryOne('SELECT * FROM deployments WHERE id = $1', [deploymentId]);
  if (!target) throw new Error('Deployment not found');
  if (!target.image_tag) throw new Error('That deployment has no image (it never built successfully)');
  const latestActive = await queryOne(
    `SELECT * FROM deployments WHERE service_id = $1 AND environment_id = $2 AND status = 'active'`,
    [target.service_id, target.environment_id]
  );
  const dep = await createDeployment({
    serviceId: target.service_id,
    environmentId: target.environment_id,
    imageTag: target.image_tag,
    skipBuild: true,
  });
  if (latestActive) {
    await query(`UPDATE deployments SET status = 'rolled_back' WHERE id = $1`, [latestActive.id]);
  }
  return dep;
}

export async function removeServiceResources(serviceId: string, environmentId: string) {
  await removeServiceContainers(serviceId, environmentId);
}
