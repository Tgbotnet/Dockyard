import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import tarFs from 'tar-fs';
import { Queue } from 'bullmq';
import { config } from '../config.js';
import { query, queryOne, pool } from '../db.js';
import { decrypt } from './crypto.js';
import { getEffectiveCloudflareIds, syncCloudflareDomain } from './cloudflare.js';
import { getDockerDaemonId } from './reconcile.js';
import { withDockerRepair } from './doctor.js';
import {
  docker,
  startContainer,
  removeServiceContainers,
  detectImagePort,
  pruneDockerJunk,
  pullImage,
  removeContainerById,
  stopContainerById,
  RegistryAuth,
  consumeDockerJsonStream,
  createDockerProgressThrottler,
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

let activeDeploysCount = 0;

export function getActiveDeployCount(): number {
  return activeDeploysCount;
}

let queue: Queue | null = null;

export function getDeployQueue(): Queue {
  if (!queue) {
    queue = new Queue(config.deployQueueName, {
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

function redactSecret(text: string, extraSecrets: string[] = []): string {
  let out = text;
  const secrets = [config.githubToken, ...extraSecrets].filter((s): s is string => Boolean(s && s.length >= 4));
  for (const s of secrets) {
    out = out.split(s).join('***');
    const enc = encodeURIComponent(s);
    if (enc !== s) out = out.split(enc).join('***');
  }
  return out;
}

function defaultGitUsername(repoUrl: string): string {
  const lower = repoUrl.toLowerCase();
  if (lower.includes('gitlab.')) return 'oauth2';
  if (lower.includes('bitbucket.')) return 'x-token-auth';
  return 'x-access-token';
}

function buildGitAuthArgs(repoUrl: string, username?: string | null, token?: string | null): {
  gitConfigArgs: string[];
  secrets: string[];
} {
  const secrets: string[] = [];
  if (!/^https?:\/\//i.test(repoUrl) || repoUrl.includes('@')) {
    return { gitConfigArgs: [], secrets };
  }
  const effectiveToken =
    token?.trim() || (config.githubToken && /^https:\/\/github\.com\//i.test(repoUrl) ? config.githubToken : '');
  if (!effectiveToken) return { gitConfigArgs: [], secrets };
  const user = username?.trim() || defaultGitUsername(repoUrl);
  const basic = Buffer.from(`${user}:${effectiveToken}`).toString('base64');
  secrets.push(effectiveToken, basic);
  return {
    gitConfigArgs: ['-c', 'credential.helper=', '-c', `http.extraHeader=Authorization: Basic ${basic}`],
    secrets,
  };
}

function safeDecrypt(enc: string | null | undefined): string | null {
  if (!enc) return null;
  try {
    return decrypt(enc) || null;
  } catch {
    return null;
  }
}

function validateRepoUrl(repoUrl: string): void {
  const trimmed = repoUrl.trim();
  if (!trimmed) throw new Error('Repository URL is empty');
  if (trimmed.startsWith('-')) throw new Error('Invalid repository URL');
  const allowed =
    /^https?:\/\/[^\s]+$/i.test(trimmed) ||
    /^git@[a-zA-Z0-9._-]+:[a-zA-Z0-9._\-/]+(?:\.git)?$/.test(trimmed);
  if (!allowed) {
    throw new Error('Only http://, https://, and git@ repository URLs are allowed');
  }
}

export async function enqueueDeploy(
  deploymentId: string,
  skipBuild = false,
  rollbackFromId?: string
) {
  const q = getDeployQueue();
  await q.add('deploy', { deploymentId, skipBuild, rollbackFromId }, { jobId: deploymentId });
}

export async function createDeployment(opts: {
  serviceId: string;
  environmentId: string;
  imageTag?: string | null;
  skipBuild?: boolean;
  rollbackFromId?: string;
}) {
  const row = await queryOne(
    `INSERT INTO deployments (service_id, environment_id, status, image_tag)
     VALUES ($1, $2, 'queued', $3) RETURNING *`,
    [opts.serviceId, opts.environmentId, opts.imageTag ?? null]
  );
  await enqueueDeploy(row.id, Boolean(opts.skipBuild), opts.rollbackFromId);
  await publish(CHANNELS.envEvents(opts.environmentId), JSON.stringify({ type: 'deployment', serviceId: opts.serviceId, status: 'queued', deploymentId: row.id }));
  return row;
}

export async function cancelDeployment(deploymentId: string): Promise<boolean> {
  const dep = await queryOne('SELECT * FROM deployments WHERE id = $1', [deploymentId]);
  if (!dep) return false;
  if (!['queued', 'building', 'deploying'].includes(dep.status)) return false;
  await query(
    `UPDATE deployments SET status = 'stopped', error = 'Cancelled by user', finished_at = now()
      WHERE id = $1 AND status IN ('queued','building','deploying')`,
    [deploymentId]
  );
  // Best-effort abort signal via Redis for the worker process.
  await publish(`rc:cancel:${deploymentId}`, 'cancel');
  await publish(
    CHANNELS.envEvents(dep.environment_id),
    JSON.stringify({ type: 'deployment', serviceId: dep.service_id, status: 'stopped', deploymentId })
  );
  return true;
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

function makeLogger(
  deploymentId: string,
  extraSecrets: string[] = []
): { log: LogFn; flush: () => Promise<void> } {
  const channel = CHANNELS.buildLogs(deploymentId);
  const pending: string[] = [];
  let flushTimer: NodeJS.Timeout | null = null;
  let flushing: Promise<void> | null = null;
  let dropped = 0;

  const drainOnce = async (): Promise<void> => {
    while (pending.length > 0) {
      const batch = pending.splice(0, 100);
      if (dropped > 0) {
        batch.unshift(`[... ${dropped} intermediate progress lines omitted to protect memory ...]`);
        dropped = 0;
      }
      try {
        await query(
          'INSERT INTO build_logs (deployment_id, message) SELECT $1, unnest($2::text[])',
          [deploymentId, batch]
        );
      } catch {
        /* ignore log persistence errors */
      }
    }
  };

  const flush = async (): Promise<void> => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (flushing) {
      await flushing;
    }
    if (pending.length === 0) return;
    flushing = drainOnce().finally(() => {
      flushing = null;
    });
    await flushing;
  };

  const scheduleFlush = () => {
    if (pending.length >= 50) {
      void flush();
      return;
    }
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        void flush();
      }, 150);
      flushTimer.unref?.();
    }
  };

  const log: LogFn = (line: string) => {
    const text = redactSecret(String(line), extraSecrets)
      .split(/\r?\n/)
      .filter((l) => l.length > 0);
    for (const raw of text) {
      const l = raw.length > 4000 ? raw.slice(0, 4000) : raw;
      const ts = new Date().toISOString();
      if (pending.length >= 2000) {
        // Drop oldest intermediate line so memory stays strictly bounded on massive builds.
        pending.shift();
        dropped++;
      }
      pending.push(l);
      void publish(channel, JSON.stringify({ ts, line: l }));
    }
    scheduleFlush();
  };

  return { log, flush };
}

function runStreaming(
  cmd: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; log: LogFn; signal?: AbortSignal }
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new Error('Deployment cancelled'));
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env || process.env });
    const onAbort = () => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      reject(new Error('Deployment cancelled'));
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    let buffer = '';
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString();
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop() || '';
      for (const line of parts) if (line.trim().length > 0) void opts.log(line);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => {
      opts.signal?.removeEventListener('abort', onAbort);
      reject(new Error(`Failed to start ${cmd}: ${redactSecret(err.message)}`));
    });
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort);
      if (opts.signal?.aborted) return;
      if (buffer.trim()) void opts.log(buffer);
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}`));
    });
  });
}

async function cloneRepo(
  service: ServiceRow,
  dir: string,
  log: LogFn,
  signal?: AbortSignal,
  extraSecrets?: string[]
): Promise<{ sha: string; message: string }> {
  validateRepoUrl(service.repo_url || '');
  const branch = service.branch?.trim();
  if (branch && branch.startsWith('-')) throw new Error('Invalid branch name');
  const gitToken = safeDecrypt(service.git_token_enc);
  const { gitConfigArgs, secrets } = buildGitAuthArgs(service.repo_url!, service.git_username, gitToken);
  if (extraSecrets) extraSecrets.push(...secrets);
  const authNote = gitConfigArgs.length ? ' (with credentials)' : '';
  await log(`Cloning ${service.repo_url} (branch ${branch || 'default'})${authNote} ...`);
  const args = [...gitConfigArgs, 'clone', '--depth', '1'];
  if (branch) args.push('--branch', branch);
  args.push('--', service.repo_url!, dir);
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  await runStreaming('git', args, { log, signal, env });
  let sha = '';
  let message = '';
  try {
    sha = (
      await fs.readFile(path.join(dir, '.git', 'refs', 'heads', branch || 'main'), 'utf8')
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
      signal,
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
  log: LogFn,
  signal?: AbortSignal
): Promise<void> {
  const resolved = path.resolve(dir, dockerfile);
  if (!resolved.startsWith(path.resolve(dir) + path.sep) && resolved !== path.resolve(dir)) {
    throw new Error('Dockerfile path escapes repository root');
  }
  await log(`Building Dockerfile ${dockerfile} -> ${tag}`);
  const tar = tarFs.pack(dir, {
    ignore: (name: string) => /(^|\/)(\.git|node_modules)(\/|$)/.test(name),
  });
  let tarError: Error | null = null;
  tar.on('error', (err: any) => {
    tarError = err instanceof Error ? err : new Error(String(err));
  });
  const onAbort = () => {
    try {
      tar.destroy();
    } catch {
      /* ignore */
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const stream = await docker.buildImage(tar as any, {
      t: tag,
      dockerfile,
      rm: true,
      pull: false,
    });
    const throttler = createDockerProgressThrottler(log);
    await consumeDockerJsonStream(stream, {
      signal,
      onEvent: throttler,
    });
    if (tarError) throw tarError;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    onAbort();
  }
  await log('Docker image built.');
}

/**
 * Built-in zero-config Dockerfile generator. Used when Nixpacks is unavailable or fails
 * (for example in nested/restricted Docker sandboxes where the Nix store cannot be executed).
 */
async function generateAutoDockerfile(
  dir: string,
  service?: ServiceRow
): Promise<{ stack: string; dockerfile: string } | null> {
  const exists = async (name: string) => {
    try {
      await fs.access(path.join(dir, name));
      return true;
    } catch {
      return false;
    }
  };
  const customBuild = service?.build_command?.trim();
  const customStart = service?.start_command?.trim();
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
    if (customStart) cmd = JSON.stringify(['sh', '-c', customStart]);
    else if (scripts.start) cmd = '["sh","-c","npm start"]';
    else if (entry) cmd = JSON.stringify(['node', entry]);
    else cmd = '["sh","-c","node index.js"]';
    const buildStep = customBuild
      ? ` && ${customBuild}`
      : scripts.build
        ? ' && npm run build'
        : '';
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
    const cmd = customStart ? JSON.stringify(['sh', '-c', customStart]) : JSON.stringify(['python', entry]);
    return {
      stack: 'python',
      dockerfile: `FROM python:3.12-slim
WORKDIR /app
COPY . .
${hasReq ? 'RUN pip install --no-cache-dir -r requirements.txt' : ''}${customBuild ? `\nRUN ${customBuild}` : ''}
ENV PORT=3000
EXPOSE 3000
CMD ${cmd}
`,
    };
  }
  if (await exists('go.mod')) {
    const files = await fs.readdir(dir);
    const mainGo = files.includes('main.go') ? '.' : './cmd/server';
    const buildCmd = customBuild || `go build -o /out/server ${mainGo}`;
    const cmd = customStart ? JSON.stringify(['sh', '-c', customStart]) : '["/app/server"]';
    return {
      stack: 'go',
      dockerfile: `FROM golang:1.22-alpine AS build
WORKDIR /src
COPY . .
RUN ${buildCmd}
FROM alpine:3.20
WORKDIR /app
COPY --from=build /out/server /app/server
ENV PORT=3000
EXPOSE 3000
CMD ${cmd}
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

async function autoBuild(
  dir: string,
  tag: string,
  service: ServiceRow,
  log: LogFn,
  signal?: AbortSignal
): Promise<void> {
  const nixpacksDisabled = process.env.NIXPACKS_DISABLE === '1';
  if (!nixpacksDisabled) {
    try {
      await buildNixpacks(dir, tag, service, log, signal);
      return;
    } catch (err: any) {
      if (signal?.aborted) throw err;
      const first = String(err?.message || err).split('\n')[0];
      await log(`Nixpacks build failed: ${first}`);
    }
  }
  const auto = await generateAutoDockerfile(dir, service);
  if (!auto) {
    throw new Error('Nixpacks build failed and no zero-config stack (Node, Python, Go, static) was detected');
  }
  await log(`Falling back to built-in zero-config builder (stack: ${auto.stack})`);
  await fs.writeFile(path.join(dir, '.railclone.Dockerfile'), auto.dockerfile, 'utf8');
  await buildDockerfile(dir, tag, '.railclone.Dockerfile', log, signal);
}

async function buildNixpacks(
  dir: string,
  tag: string,
  service: ServiceRow,
  log: LogFn,
  signal?: AbortSignal
): Promise<void> {
  await log(`No Dockerfile found — building with Nixpacks -> ${tag}`);
  const env: NodeJS.ProcessEnv = { ...process.env, NIXPACKS_NO_CACHE: process.env.NIXPACKS_NO_CACHE || '1' };
  if (service.start_command) env.NIXPACKS_START_CMD = service.start_command;
  if (service.build_command) env.NIXPACKS_BUILD_CMD = service.build_command;
  await runStreaming('nixpacks', ['build', dir, '--name', tag], { log, env, signal });
  await log('Nixpacks image built.');
}

/**
 * Inspect a cloned repo for Docker build/image definitions before falling back
 * to Nixpacks / zero-config builders.
 * Priority:
 *  1) Explicit `service.dockerfile_path`
 *  2) Root Dockerfile / Containerfile / Dockerfile.prod / Dockerfile.production
 *  3) Common nested Dockerfiles (docker/, .docker/, deploy/, app/)
 *  4) docker-compose.yml / compose.yml (`build:` Dockerfile or `image:` ref)
 */
async function detectRepoDockerSource(
  buildDir: string,
  service: ServiceRow
): Promise<
  | { kind: 'dockerfile'; dockerfile: string; contextDir: string; label: string }
  | { kind: 'image'; image: string; label: string }
  | null
> {
  const exists = async (rel: string) => {
    try {
      const stat = await fs.stat(path.join(buildDir, rel));
      return stat.isFile();
    } catch {
      return false;
    }
  };

  const explicit = service.dockerfile_path?.trim();
  if (explicit) {
    return {
      kind: 'dockerfile',
      dockerfile: explicit,
      contextDir: buildDir,
      label: `configured Dockerfile (${explicit})`,
    };
  }

  for (const candidate of [
    'Dockerfile',
    'dockerfile',
    'Containerfile',
    'Dockerfile.prod',
    'Dockerfile.production',
    'docker/Dockerfile',
    '.docker/Dockerfile',
    'deploy/Dockerfile',
    'app/Dockerfile',
  ]) {
    if (await exists(candidate)) {
      return {
        kind: 'dockerfile',
        dockerfile: candidate,
        contextDir: buildDir,
        label: `Dockerfile (${candidate})`,
      };
    }
  }

  // Check Compose files for either a `build:` Dockerfile or a prebuilt `image:` reference.
  for (const composeFile of [
    'docker-compose.yml',
    'docker-compose.yaml',
    'compose.yml',
    'compose.yaml',
  ]) {
    if (!(await exists(composeFile))) continue;
    const raw = await fs.readFile(path.join(buildDir, composeFile), 'utf8').catch(() => '');
    if (!raw) continue;
    const lines = raw.split(/\r?\n/);
    const buildCtxMatch = raw.match(/^\s{4,8}context:\s*['"]?([^\s'"#]+)['"]?\s*$/m);
    const buildSimpleMatch = raw.match(/^\s{4,6}build:\s*['"]?([^\s'"#]+)['"]?\s*$/m);
    const buildDfMatch = raw.match(/^\s{4,8}dockerfile:\s*['"]?([^\s'"#]+)['"]?\s*$/m);

    if (buildCtxMatch || buildSimpleMatch || buildDfMatch) {
      const relCtx = (buildCtxMatch?.[1] || buildSimpleMatch?.[1] || '.').trim();
      const ctxDir = path.resolve(buildDir, relCtx);
      const safeCtx =
        ctxDir.startsWith(path.resolve(buildDir) + path.sep) || ctxDir === path.resolve(buildDir)
          ? ctxDir
          : buildDir;
      const dfRel = (buildDfMatch?.[1] || 'Dockerfile').trim();
      if (await exists(path.relative(buildDir, path.join(safeCtx, dfRel)))) {
        return {
          kind: 'dockerfile',
          dockerfile: dfRel,
          contextDir: safeCtx,
          label: `Dockerfile from ${composeFile} (${path.relative(buildDir, path.join(safeCtx, dfRel))})`,
        };
      }
    }

    // Look for a primary app `image:` line (skip infrastructure DB/cache images when possible).
    const images: string[] = [];
    for (const l of lines) {
      const m = l.match(/^\s{4,8}image:\s*['"]?([^\s'"#]+)['"]?\s*$/);
      if (m?.[1] && !m[1].includes('${')) images.push(m[1].trim());
    }
    const nonInfra = images.find(
      (img) => !/^(postgres|redis|mysql|mariadb|mongo|valkey|rabbitmq|memcached|traefik|nginx-proxy|caddy)(:|\/|$)/i.test(img)
    );
    const picked = nonInfra || images[0];
    if (picked) {
      return {
        kind: 'image',
        image: picked,
        label: `Docker image from ${composeFile} (${picked})`,
      };
    }
  }

  return null;
}

export async function performDeploy(
  deploymentId: string,
  skipBuild: boolean,
  opts: { signal?: AbortSignal; rollbackFromId?: string } = {}
): Promise<{ ok: boolean; error?: string }> {
  const extraSecrets: string[] = [];
  const { log, flush: flushLogs } = makeLogger(deploymentId, extraSecrets);
  const dep = await queryOne('SELECT * FROM deployments WHERE id = $1', [deploymentId]);
  if (!dep) return { ok: false, error: 'Deployment not found' };
  if (dep.status === 'stopped' && dep.error === 'Cancelled by user') {
    return { ok: false, error: 'cancelled' };
  }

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
  activeDeploysCount++;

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
      const commit = await cloneRepo(service, buildDir, log, opts.signal, extraSecrets);
      await query('UPDATE deployments SET commit_sha = $2, commit_message = $3 WHERE id = $1', [
        deploymentId,
        commit.sha || null,
        commit.message || null,
      ]);

      const repairCtx = {
        deploymentId,
        serviceId: service.id,
        serviceName: service.name,
        environmentId: environment.id,
        projectId: project.id,
        log,
        signal: opts.signal,
      };
      const dockerSource = await detectRepoDockerSource(buildDir, service);
      if (dockerSource?.kind === 'dockerfile') {
        const tagToBuild = imageTag!;
        await log(`Detected ${dockerSource.label} — building with Docker`);
        await withDockerRepair(
          `docker build (${service.name})`,
          () => buildDockerfile(dockerSource.contextDir, tagToBuild, dockerSource.dockerfile, log, opts.signal),
          repairCtx
        );
      } else if (dockerSource?.kind === 'image') {
        const registryPassword = safeDecrypt(service.registry_password_enc);
        const auth: RegistryAuth | undefined =
          registryPassword || service.registry_username
            ? {
                serveraddress: service.registry_server || undefined,
                username: service.registry_username || undefined,
                password: registryPassword || undefined,
              }
            : undefined;
        if (registryPassword) extraSecrets.push(registryPassword);
        await log(`Detected ${dockerSource.label} — pulling Docker image instead of building`);
        imageTag = dockerSource.image;
        await withDockerRepair(
          `image pull (${imageTag})`,
          () => pullImage(imageTag!, log, auth, { signal: opts.signal }),
          repairCtx
        );
      } else {
        const dirToBuild = buildDir!;
        const tagToBuild = imageTag!;
        await log('No Dockerfile or Docker image detected — building with Nixpacks / zero-config builder');
        await withDockerRepair(
          `auto build (${service.name})`,
          () => autoBuild(dirToBuild, tagToBuild, service, log, opts.signal),
          repairCtx
        );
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
        const registryPassword = safeDecrypt(service.registry_password_enc);
        const auth: RegistryAuth | undefined =
          registryPassword || service.registry_username
            ? {
                serveraddress: service.registry_server || undefined,
                username: service.registry_username || undefined,
                password: registryPassword || undefined,
              }
            : undefined;
        if (registryPassword) extraSecrets.push(registryPassword);
        await log(`Pulling image ${imageTag}${auth ? ' (with registry credentials)' : ''} ...`);
        await withDockerRepair(
          `image pull (${imageTag})`,
          () => pullImage(imageTag!, log, auth, { signal: opts.signal }),
          {
            deploymentId,
            serviceId: service.id,
            serviceName: service.name,
            environmentId: environment.id,
            projectId: project.id,
            log,
            signal: opts.signal,
          }
        );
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
    // Peek at raw service PORT var so if the user set PORT in Variables without
    // setting the Settings Port field, we respect it instead of overwriting with 3000.
    const { getRawVariables } = await import('./vars.js');
    const rawVarsPeek = await getRawVariables(environment.id).catch(() => ({
      shared: {} as Record<string, string>,
      services: {} as Record<string, Record<string, string>>,
    }));
    const rawPortStr = rawVarsPeek.services?.[service.name]?.PORT || rawVarsPeek.shared?.PORT || '';
    const envPortNum = /^\d+$/.test(rawPortStr.trim()) ? Number(rawPortStr.trim()) : null;
    const validEnvPort = envPortNum && envPortNum >= 1 && envPortNum <= 65535 ? envPortNum : null;

    const port =
      service.port && service.port > 0
        ? service.port
        : validEnvPort
          ? validEnvPort
          : detectPort(service, imagePort);
    const hasPort = port !== null && port > 0;
    const effectivePublicNetworking = Boolean(service.public_networking && hasPort);
    const effectiveCheckType: 'http' | 'tcp' | 'none' = hasPort ? service.check_type : 'none';

    // Keep deployment and service port in sync when a port exists.
    // Never invent a fake port (e.g. 3000) for worker/bot services with no exposed port.
    await query('UPDATE deployments SET port = $2 WHERE id = $1', [deploymentId, hasPort ? port : null]).catch(() => {});
    if (hasPort && (!service.port || service.port <= 0)) {
      await query('UPDATE services SET port = $2, updated_at = now() WHERE id = $1', [service.id, port]).catch(() => {});
      service.port = port;
    }

    // Keep any custom Cloudflare domains synced for this service when CF API is configured.
    if (effectivePublicNetworking && getEffectiveCloudflareIds().configured) {
      const cfDomains = await query<{ id: string; host: string; cf_synced: boolean; is_generated: boolean }>(
        `SELECT id, host, cf_synced, is_generated FROM domains
          WHERE service_id = $1 AND environment_id = $2 AND (cf_synced = true OR is_generated = false)`,
        [service.id, environment.id]
      ).catch(() => []);
      for (const dom of cfDomains) {
        const res = await syncCloudflareDomain(dom.host, { servicePort: port });
        await query(
          `UPDATE domains
              SET cf_synced = $2,
                  cf_zone_id = COALESCE($3, cf_zone_id),
                  cf_record_id = COALESCE($4, cf_record_id),
                  cf_sync_error = $5,
                  cf_synced_at = CASE WHEN $2 THEN now() ELSE cf_synced_at END
            WHERE id = $1`,
          [dom.id, res.ok, res.zoneId || null, res.recordId || null, res.ok ? null : res.error || 'Sync failed']
        ).catch(() => {});
        if (res.ok) await log(`Synced Cloudflare domain ${dom.host} (service port :${port})`);
      }
    }

    // Environment: every service in the project, ports, domains for this environment.
    const allServices = await query<ServiceRow>(
      'SELECT * FROM services WHERE project_id = $1 ORDER BY created_at ASC',
      [project.id]
    );
    const ports = new Map<string, number | null>();
    for (const s of allServices) {
      if (s.id === service.id) {
        ports.set(s.id, hasPort ? port : null);
      } else if (s.port && s.port > 0) {
        ports.set(s.id, s.port);
      } else {
        const p = await detectImagePort(s.image || '');
        ports.set(s.id, detectPort(s, p));
      }
    }
    const hostPorts = new Map<string, number | null>();
    for (const s of allServices) hostPorts.set(s.id, s.host_port ?? null);

    // Auto-generate a public domain only for public services that expose a port.
    const domainsByService = await getDomainsByService(environment.id);
    if (effectivePublicNetworking && (domainsByService.get(service.id) || []).length === 0) {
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
    // Only set PORT when the service actually has a port.
    // When it does, the routing/health-check port is the source of truth so a
    // service variable called PORT never drifts from Traefik and the health probe.
    if (hasPort) {
      if (resolvedEnv.PORT && resolvedEnv.PORT !== String(port)) {
        await log(
          `Service variable PORT=${resolvedEnv.PORT} overridden with the service port ${port}`
        );
      }
      resolvedEnv.PORT = String(port);
    } else {
      delete resolvedEnv.PORT;
    }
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
    const domains = effectivePublicNetworking ? domainsByService.get(service.id) || [] : [];

    await setStatus(deploymentId, 'deploying');
    await broadcast('deploying');
    await log(
      hasPort
        ? `Deploying ${imageTag} — public networking ${effectivePublicNetworking ? 'on' : 'off'}, port ${port}`
        : `Deploying ${imageTag} — no port configured or exposed (worker/process mode, no HTTP routing or port health check)`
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
      started = await withDockerRepair(
        `container start (${service.name})`,
        () =>
          startContainer(
            {
              projectId: project.id,
              serviceId: service.id,
              environmentId: environment.id,
              deploymentId,
              serviceName: normalizeName(service.name),
              image: imageTag!,
              env: resolvedEnv,
              port: hasPort ? port : null,
              publicNetworking: effectivePublicNetworking,
              checkType: effectiveCheckType,
              healthcheckPath: service.healthcheck_path || '/',
              cpuLimit: service.cpu_limit ? Number(service.cpu_limit) : null,
              memoryLimitMb: service.memory_limit,
              volumes: volumes.map((v) => ({ dockerName: v.docker_name, mountPath: v.mount_path })),
              domains,
              cmdOverride: service.start_command?.trim() || null,
              restartPolicy: (service as any).restart_policy || 'unless-stopped',
            },
            log,
            config.deployHealthTimeoutMs,
            opts.signal
          ),
        {
          deploymentId,
          serviceId: service.id,
          serviceName: service.name,
          environmentId: environment.id,
          projectId: project.id,
          log,
          signal: opts.signal,
        }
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

    if (opts.signal?.aborted) {
      await removeContainerById(started.containerId);
      for (const prev of previous) {
        if (prev.container_id) await docker.getContainer(prev.container_id).start().catch(() => {});
      }
      throw new Error('Deployment cancelled');
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (opts.rollbackFromId) {
        await client.query(
          `UPDATE deployments SET status = 'rolled_back', finished_at = now()
            WHERE id = $1 AND status = 'active'`,
          [opts.rollbackFromId]
        );
      }
      await client.query(
        `UPDATE deployments SET status = 'stopped', finished_at = now()
          WHERE service_id = $1 AND environment_id = $2 AND status = 'active' AND id <> $3`,
        [service.id, environment.id, deploymentId]
      );
      const daemonId = await getDockerDaemonId();
      await client.query(
        `UPDATE deployments SET status = 'active', container_id = $2, container_name = $3,
                docker_id = $4, finished_at = now(), error = NULL
          WHERE id = $1`,
        [deploymentId, started.containerId, started.containerName, daemonId]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      await removeContainerById(started.containerId);
      throw err;
    } finally {
      client.release();
    }

    for (const prev of previous) {
      if (prev.container_id && prev.container_id !== started.containerId) {
        await removeContainerById(prev.container_id);
      }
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
    const message = redactSecret(err?.message ? String(err.message) : String(err), extraSecrets);
    await log(`ERROR: ${message}`);
    await setStatus(deploymentId, opts.signal?.aborted ? 'stopped' : 'failed', {
      error: message,
      finished_at: new Date(),
    });
    await broadcast(opts.signal?.aborted ? 'stopped' : 'failed');
    return { ok: false, error: message };
  } finally {
    activeDeploysCount = Math.max(0, activeDeploysCount - 1);
    await flushLogs().catch(() => {});
    if (buildDir) {
      await fs.rm(buildDir, { recursive: true, force: true }).catch(() => {});
    }
    // Never prune build cache or dangling layers while another concurrent deploy
    // is still building/pulling — that causes containerd ingest races and crashes
    // large multi-layer images even when disk and RAM are abundant.
    if (config.autoPruneDocker && activeDeploysCount === 0) {
      void pruneDockerJunk({
        unusedAge: config.autoPruneImageAge,
        includeBuildCache: Boolean(buildDir),
      }).catch(() => {});
    }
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
    `SELECT id FROM deployments WHERE service_id = $1 AND environment_id = $2 AND status = 'active'`,
    [target.service_id, target.environment_id]
  );
  // Only mark the previous active deployment as rolled_back atomically once the
  // replacement passes health checks — keeps the old container live if rollback fails.
  const dep = await createDeployment({
    serviceId: target.service_id,
    environmentId: target.environment_id,
    imageTag: target.image_tag,
    skipBuild: true,
    rollbackFromId: latestActive?.id,
  });
  return dep;
}

export async function removeServiceResources(serviceId: string, environmentId: string) {
  await removeServiceContainers(serviceId, environmentId);
}
