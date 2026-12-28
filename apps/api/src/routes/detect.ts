import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { detectImagePort } from '../lib/docker.js';

/**
 * Render-style "Language / Runtime" auto-detection.
 *
 * Before creating a service, the dashboard asks this endpoint what the source
 * looks like: repo language, whether a Dockerfile is present, what build/start
 * commands fit, and which port to expose. Detection is read-only and never
 * creates a service or deploys anything.
 */

export interface DetectResult {
  kind: 'repo' | 'image';
  runtime: string; // node | python | go | rust | ruby | dockerfile | static | image | unknown
  label: string;
  dockerfile: string | null;
  image?: string | null;
  buildCommand: string | null;
  startCommand: string | null;
  port: number | null;
  healthcheckPath: string;
  branch: string | null;
  evidence: string[];
  notes: string[];
}

const INFRA_IMAGE_RE =
  /^(postgres|redis|mysql|mariadb|mongo|valkey|rabbitmq|memcached|traefik|nginx-proxy|caddy|watchtower)(:|\/|$)/i;

/**
 * Detect when the user pastes a direct Docker image reference or a GitHub/GHCR
 * container package URL into the Git Repo field, and normalize it to an image ref.
 */
export function parseDirectDockerImageInput(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;

  // GitHub package URLs:
  //   https://github.com/<owner>/<repo>/pkgs/container/<pkg>
  //   https://github.com/orgs/<owner>/packages/container/package/<pkg>
  //   https://github.com/users/<owner>/packages/container/package/<pkg>
  const ghPkg = s.match(
    /^https?:\/\/github\.com\/([^/\s]+)\/[^/\s]+\/pkgs\/container\/([^/?#\s]+)/i
  );
  if (ghPkg) {
    const owner = ghPkg[1].toLowerCase();
    const pkg = decodeURIComponent(ghPkg[2]).toLowerCase();
    return `ghcr.io/${owner}/${pkg}:latest`;
  }
  const ghOrgPkg = s.match(
    /^https?:\/\/github\.com\/(?:orgs|users)\/([^/\s]+)\/packages\/container\/package\/([^/?#\s]+)/i
  );
  if (ghOrgPkg) {
    const owner = ghOrgPkg[1].toLowerCase();
    const pkg = decodeURIComponent(ghOrgPkg[2]).toLowerCase();
    return `ghcr.io/${owner}/${pkg}:latest`;
  }

  // https://ghcr.io/owner/image[:tag] or https://docker.io/...
  const httpReg = s.match(
    /^https?:\/\/((?:ghcr\.io|docker\.io|index\.docker\.io|quay\.io|gcr\.io|public\.ecr\.aws)\/[^\s?#]+)/i
  );
  if (httpReg) {
    return httpReg[1].replace(/\/+$/, '');
  }

  // Bare registry reference pasted into repo URL field (no scheme)
  if (
    !/^https?:\/\//i.test(s) &&
    !/^git@/i.test(s) &&
    /^(?:ghcr\.io|docker\.io|quay\.io|gcr\.io|public\.ecr\.aws)\/[^\s]+$/i.test(s)
  ) {
    return s;
  }

  return null;
}

function redact(text: string, extraSecrets: string[] = []): string {
  let out = text;
  const secrets = [config.githubToken, ...extraSecrets].filter((s): s is string => Boolean(s && s.length >= 4));
  for (const s of secrets) {
    out = out.split(s).join('***');
    const enc = encodeURIComponent(s);
    if (enc !== s) out = out.split(enc).join('***');
  }
  return out;
}

function detectGitAuthArgs(repoUrl: string, username?: string, token?: string): {
  args: string[];
  secrets: string[];
} {
  if (!/^https?:\/\//i.test(repoUrl) || repoUrl.includes('@')) return { args: [], secrets: [] };
  const effectiveToken =
    token?.trim() || (config.githubToken && /^https:\/\/github\.com\//i.test(repoUrl) ? config.githubToken : '');
  if (!effectiveToken) return { args: [], secrets: [] };
  const lower = repoUrl.toLowerCase();
  const user =
    username?.trim() ||
    (lower.includes('gitlab.') ? 'oauth2' : lower.includes('bitbucket.') ? 'x-token-auth' : 'x-access-token');
  const basic = Buffer.from(`${user}:${effectiveToken}`).toString('base64');
  return {
    args: ['-c', 'credential.helper=', '-c', `http.extraHeader=Authorization: Basic ${basic}`],
    secrets: [effectiveToken, basic],
  };
}

function validateDetectRepoUrl(repoUrl: string): void {
  const trimmed = repoUrl.trim();
  if (!trimmed || trimmed.startsWith('-')) throw new Error('Invalid repository URL');
  const ok =
    /^https?:\/\/[^\s]+$/i.test(trimmed) ||
    /^git@[a-zA-Z0-9._-]+:[a-zA-Z0-9._\-/]+(?:\.git)?$/.test(trimmed);
  if (!ok) throw new Error('Only http://, https://, and git@ repository URLs are allowed');
}

function run(
  cmd: string,
  args: string[],
  cwd?: string,
  timeoutMs = 45_000,
  extraSecrets: string[] = []
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} timed out`));
    }, timeoutMs);
    child.stdout.on('data', (d) => (out += String(d)));
    child.stderr.on('data', (d) => (err += String(d)));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(redact(e.message, extraSecrets)));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${cmd} exited ${code}: ${redact(err.slice(0, 400), extraSecrets)}`));
    });
  });
}

/** Detect from a repository URL by shallow-cloning it into a temp dir. */
export async function detectRepo(
  repoUrl: string,
  branch?: string,
  gitUsername?: string,
  gitToken?: string
): Promise<DetectResult> {
  validateDetectRepoUrl(repoUrl);
  if (branch && branch.startsWith('-')) throw new Error('Invalid branch name');
  const { args: authArgs, secrets } = detectGitAuthArgs(repoUrl, gitUsername, gitToken);
  const evidence: string[] = [];
  const notes: string[] = [];
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dockyard-detect-'));
  try {
    const args = [...authArgs, 'clone', '--depth', '1'];
    if (branch) args.push('--branch', branch);
    args.push('--', repoUrl, dir);
    let actualBranch: string | null = branch || null;
    const unknown = (notes: string[]): DetectResult => ({
      kind: 'repo',
      runtime: 'unknown',
      label: 'Unknown',
      dockerfile: null,
      buildCommand: null,
      startCommand: null,
      port: 3000,
      healthcheckPath: '/',
      branch: actualBranch,
      evidence,
      notes,
    });
    try {
      await run('git', args, undefined, 60_000, secrets);
      evidence.push('cloned repository');
    } catch (err: any) {
      if (!branch) {
        return unknown([`Could not clone the repository: ${err.message}`]);
      }
      // The requested branch may not exist (the repo may default to master or
      // another name). Retry against the repo's default branch and report it.
      try {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
        await fs.mkdir(dir, { recursive: true });
        await run('git', [...authArgs, 'clone', '--depth', '1', '--', repoUrl, dir], undefined, 60_000, secrets);
        evidence.push(`branch "${branch}" not found — using the repo default branch`);
        actualBranch = null;
        try {
          actualBranch =
            (await run('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'])).trim() || null;
        } catch {
          /* ignore */
        }
        if (actualBranch) {
          evidence.push(`default branch is "${actualBranch}"`);
          notes.push(`Branch "${branch}" does not exist; detected "${actualBranch}" instead.`);
        }
      } catch (retryErr: any) {
        return unknown([`Could not clone the repository: ${retryErr.message}`]);
      }
    }

    const has = async (name: string) => {
      try {
        await fs.access(path.join(dir, name));
        return true;
      } catch {
        return false;
      }
    };
    const read = async (name: string) => {
      try {
        return await fs.readFile(path.join(dir, name), 'utf8');
      } catch {
        return null;
      }
    };

    // Dockerfile wins if present — Render sets Language to Docker in that case.
    for (const df of [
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
      if (await has(df)) {
        evidence.push(`${df} found in repository`);
        return {
          kind: 'repo',
          runtime: 'dockerfile',
          label: 'Docker',
          dockerfile: df,
          buildCommand: null,
          startCommand: null,
          port: await dockerfilePort(await read(df)),
          healthcheckPath: '/',
          branch: actualBranch,
          evidence,
          notes: ['Builds from your Dockerfile; no build command applies.'],
        };
      }
    }

    // Check Compose files for a `build:` Dockerfile or a prebuilt Docker `image:`.
    for (const composeFile of [
      'docker-compose.yml',
      'docker-compose.yaml',
      'compose.yml',
      'compose.yaml',
    ]) {
      const rawCompose = await read(composeFile);
      if (!rawCompose) continue;
      const buildCtxMatch = rawCompose.match(/^\s{4,8}context:\s*['"]?([^\s'"#]+)['"]?\s*$/m);
      const buildSimpleMatch = rawCompose.match(/^\s{4,6}build:\s*['"]?([^\s'"#]+)['"]?\s*$/m);
      const buildDfMatch = rawCompose.match(/^\s{4,8}dockerfile:\s*['"]?([^\s'"#]+)['"]?\s*$/m);
      if (buildCtxMatch || buildSimpleMatch || buildDfMatch) {
        const relCtx = (buildCtxMatch?.[1] || buildSimpleMatch?.[1] || '.').trim();
        const ctxDir = path.resolve(dir, relCtx);
        const safeCtx =
          ctxDir.startsWith(path.resolve(dir) + path.sep) || ctxDir === path.resolve(dir)
            ? ctxDir
            : dir;
        const dfRel = (buildDfMatch?.[1] || 'Dockerfile').trim();
        const repoRelDf = path.relative(dir, path.join(safeCtx, dfRel));
        if (repoRelDf && !repoRelDf.startsWith('..') && (await has(repoRelDf))) {
          evidence.push(`${repoRelDf} referenced by ${composeFile}`);
          return {
            kind: 'repo',
            runtime: 'dockerfile',
            label: 'Docker',
            dockerfile: repoRelDf,
            buildCommand: null,
            startCommand: null,
            port: await dockerfilePort(await read(repoRelDf)),
            healthcheckPath: '/',
            branch: actualBranch,
            evidence,
            notes: [`Builds from ${repoRelDf} (detected via ${composeFile}).`],
          };
        }
      }

      const images: string[] = [];
      for (const line of rawCompose.split(/\r?\n/)) {
        const m = line.match(/^\s{4,8}image:\s*['"]?([^\s'"#]+)['"]?\s*$/);
        if (m?.[1] && !m[1].includes('${')) images.push(m[1].trim());
      }
      const nonInfra = images.find((img) => !INFRA_IMAGE_RE.test(img));
      const picked = nonInfra || images[0];
      if (picked) {
        let port: number | null = null;
        try {
          port = await detectImagePort(picked);
        } catch {
          port = null;
        }
        evidence.push(`Docker image "${picked}" found in ${composeFile}`);
        return {
          kind: 'image',
          runtime: 'image',
          label: 'Docker Image',
          dockerfile: null,
          image: picked,
          buildCommand: null,
          startCommand: null,
          port,
          healthcheckPath: '/',
          branch: actualBranch,
          evidence,
          notes: [`Detected Docker image "${picked}" in ${composeFile} — switched to Docker Image deployment.`],
        };
      }
    }

    const pkgRaw = await read('package.json');
    if (pkgRaw) {
      let pkg: any = {};
      try {
        pkg = JSON.parse(pkgRaw);
      } catch {
        notes.push('package.json is not valid JSON');
      }
      const scripts = pkg.scripts || {};
      evidence.push('package.json found');
      const lock =
        (await has('package-lock.json'))
          ? 'npm ci'
          : (await has('pnpm-lock.yaml'))
            ? 'pnpm install'
            : (await has('yarn.lock'))
              ? 'yarn install'
              : 'npm install';
      const build = scripts.build ? `npm run build` : null;
      let start: string | null = null;
      if (scripts.start) start = 'npm start';
      else {
        for (const f of ['index.js', 'server.js', 'app.js', 'main.js', 'index.mjs', 'server.mjs']) {
          if (await has(f)) {
            start = `node ${f}`;
            evidence.push(`${f} entry point`);
            break;
          }
        }
      }
      return {
        kind: 'repo',
        runtime: 'node',
        label: 'Node',
        dockerfile: null,
        buildCommand: build,
        startCommand: start,
        port: 3000,
        healthcheckPath: '/',
        branch: actualBranch,
        evidence,
        notes: scripts.start ? ['start script from package.json'] : [],
      };
    }

    if ((await has('requirements.txt')) || (await has('pyproject.toml')) || (await has('Pipfile'))) {
      evidence.push('Python project files found');
      const hasReq = await has('requirements.txt');
      const entry = (await has('app.py')) ? 'app.py' : (await has('main.py')) ? 'main.py' : null;
      return {
        kind: 'repo',
        runtime: 'python',
        label: 'Python',
        dockerfile: null,
        buildCommand: hasReq ? 'pip install -r requirements.txt' : null,
        startCommand: entry ? `python ${entry}` : null,
        port: 3000,
        healthcheckPath: '/',
        branch: actualBranch,
        evidence,
        notes: [],
      };
    }

    if (await has('go.mod')) {
      evidence.push('go.mod found');
      return {
        kind: 'repo',
        runtime: 'go',
        label: 'Go',
        dockerfile: null,
        buildCommand: "go build -tags netgo -ldflags '-s -w' -o app",
        startCommand: './app',
        port: 3000,
        healthcheckPath: '/',
        branch: actualBranch,
        evidence,
        notes: [],
      };
    }

    if (await has('Cargo.toml')) {
      evidence.push('Cargo.toml found');
      return {
        kind: 'repo',
        runtime: 'rust',
        label: 'Rust',
        dockerfile: null,
        buildCommand: 'cargo build --release',
        startCommand: './target/release/app',
        port: 3000,
        healthcheckPath: '/',
        branch: actualBranch,
        evidence,
        notes: [],
      };
    }

    if (await has('Gemfile')) {
      evidence.push('Gemfile found');
      return {
        kind: 'repo',
        runtime: 'ruby',
        label: 'Ruby',
        dockerfile: null,
        buildCommand: 'bundle install',
        startCommand: 'bundle exec puma',
        port: 3000,
        healthcheckPath: '/',
        branch: actualBranch,
        evidence,
        notes: [],
      };
    }

    if (await has('index.html')) {
      evidence.push('index.html found — static site');
      return {
        kind: 'repo',
        runtime: 'static',
        label: 'Static',
        dockerfile: null,
        buildCommand: null,
        startCommand: null,
        port: 3000,
        healthcheckPath: '/',
        branch: actualBranch,
        evidence,
        notes: ['Static site served by nginx.'],
      };
    }

    notes.push('No known runtime marker found — set the build and start commands manually.');
    return {
      kind: 'repo',
      runtime: 'unknown',
      label: 'Unknown',
      dockerfile: null,
      buildCommand: null,
      startCommand: null,
      port: 3000,
      healthcheckPath: '/',
      branch: actualBranch,
      evidence,
      notes,
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Pull the first EXPOSE port out of a Dockerfile, if any. */
async function dockerfilePort(raw: string | null): Promise<number | null> {
  if (!raw) return null;
  const m = raw.match(/^\s*EXPOSE\s+(\d+)/im);
  return m ? Number(m[1]) : null;
}

/** Detect from a container image reference (EXPOSE port from its config). */
export async function detectImage(image: string): Promise<DetectResult> {
  const evidence: string[] = [];
  const notes: string[] = [];
  let port: number | null = null;
  try {
    port = await detectImagePort(image);
    if (port) evidence.push(`exposed port ${port} from image config`);
    else notes.push('Image is not present locally; port could not be detected yet.');
  } catch {
    notes.push('Image is not present locally; port could not be detected yet.');
  }
  return {
    kind: 'image',
    runtime: 'image',
    label: 'Docker Image',
    dockerfile: null,
    image: image.trim(),
    buildCommand: null,
    startCommand: null,
    port,
    healthcheckPath: '/',
    branch: null,
    evidence,
    notes,
  };
}

let activeDetects = 0;
const MAX_CONCURRENT_DETECTS = 3;

export async function detectRoutes(app: FastifyInstance) {
  app.post('/api/detect', async (req, reply) => {
    const body = (req.body || {}) as {
      sourceType?: string;
      repoUrl?: string;
      branch?: string;
      image?: string;
      gitUsername?: string;
      gitToken?: string;
    };
    if (body.sourceType === 'image') {
      if (!body.image?.trim()) return reply.code(400).send({ error: 'Image is required' });
      return detectImage(body.image.trim());
    }
    if (!body.repoUrl?.trim()) return reply.code(400).send({ error: 'Repository URL is required' });
    const rawRepo = body.repoUrl.trim();
    const directImage = parseDirectDockerImageInput(rawRepo);
    if (directImage) {
      const imgRes = await detectImage(directImage);
      return {
        ...imgRes,
        evidence: [`detected Docker image reference "${directImage}"`, ...imgRes.evidence],
        notes: [`Switched to Docker Image deployment for ${directImage}.`, ...imgRes.notes],
      };
    }
    if (activeDetects >= MAX_CONCURRENT_DETECTS) {
      return reply.code(429).send({ error: 'Too many repository detections running. Please retry shortly.' });
    }
    activeDetects++;
    try {
      return await detectRepo(
        rawRepo,
        body.branch?.trim() || undefined,
        body.gitUsername?.trim() || undefined,
        body.gitToken || undefined
      );
    } catch (err: any) {
      return reply.code(400).send({ error: redact(err?.message || String(err)) });
    } finally {
      activeDetects--;
    }
  });
}
