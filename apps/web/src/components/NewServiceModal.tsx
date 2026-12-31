import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  Box,
  ChevronDown,
  Database,
  Eye,
  EyeOff,
  GitBranch,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import { Service, TemplateInfo } from '../types';

interface DetectResult {
  kind: 'repo' | 'image';
  runtime: string;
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

function suggestName(sourceType: 'repo' | 'image', value: string): string {
  const s = value.trim();
  if (!s) return '';
  let tail = '';
  if (sourceType === 'repo') {
    tail = s.split(/[/:]/).pop() || '';
    tail = tail.replace(/\.git$/i, '');
  } else {
    const noDigest = s.split('@')[0];
    const last = noDigest.split('/').pop() || '';
    tail = last.split(':')[0] || '';
  }
  return tail
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

function detectDockerImageHint(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const ghPkg = s.match(
    /^https?:\/\/github\.com\/([^/\s]+)\/[^/\s]+\/pkgs\/container\/([^/?#\s]+)/i
  );
  if (ghPkg) return `ghcr.io/${ghPkg[1].toLowerCase()}/${decodeURIComponent(ghPkg[2]).toLowerCase()}:latest`;
  const ghOrgPkg = s.match(
    /^https?:\/\/github\.com\/(?:orgs|users)\/([^/\s]+)\/packages\/container\/package\/([^/?#\s]+)/i
  );
  if (ghOrgPkg) return `ghcr.io/${ghOrgPkg[1].toLowerCase()}/${decodeURIComponent(ghOrgPkg[2]).toLowerCase()}:latest`;
  const httpReg = s.match(
    /^https?:\/\/((?:ghcr\.io|docker\.io|index\.docker\.io|quay\.io|gcr\.io|public\.ecr\.aws)\/[^\s?#]+)/i
  );
  if (httpReg) return httpReg[1].replace(/\/+$/, '');
  if (
    !/^https?:\/\//i.test(s) &&
    !/^git@/i.test(s) &&
    /^(?:ghcr\.io|docker\.io|quay\.io|gcr\.io|public\.ecr\.aws)\/[^\s]+$/i.test(s)
  ) {
    return s;
  }
  return null;
}

export default function NewServiceModal({
  open,
  onClose,
  projectId,
  environmentId,
  initialSource = 'repo',
  initialPos = { x: 80, y: 80 },
  templates = [],
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  environmentId: string;
  initialSource?: 'repo' | 'image' | 'template';
  initialPos?: { x: number; y: number };
  templates?: TemplateInfo[];
  onCreated: (service: Service, deploymentId?: string) => void;
}) {
  const [sourceType, setSourceType] = useState<'repo' | 'image' | 'template'>(initialSource);
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [dockerfilePath, setDockerfilePath] = useState('');
  const [image, setImage] = useState('');
  const [buildCommand, setBuildCommand] = useState('');
  const [startCommand, setStartCommand] = useState('');
  const [port, setPort] = useState('');
  const [portDraft, setPortDraft] = useState('');
  const [healthcheckPath, setHealthcheckPath] = useState('/');
  const [publicNetworking, setPublicNetworking] = useState(true);
  const [autoDeploy, setAutoDeploy] = useState(true);
  const [credsOpen, setCredsOpen] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [gitUsername, setGitUsername] = useState('');
  const [gitToken, setGitToken] = useState('');
  const [registryServer, setRegistryServer] = useState('');
  const [registryUsername, setRegistryUsername] = useState('');
  const [registryPassword, setRegistryPassword] = useState('');
  const [envRaw, setEnvRaw] = useState('');
  const [detecting, setDetecting] = useState(false);
  const [detected, setDetected] = useState<DetectResult | null>(null);
  const [detectErr, setDetectErr] = useState('');
  const [suggestedImage, setSuggestedImage] = useState<{ image: string; port: number | null; reason: string } | null>(null);
  const [switchedNotice, setSwitchedNotice] = useState('');
  const detectReqIdRef = useRef(0);
  const [busyMode, setBusyMode] = useState<'deploy' | 'create' | null>(null);
  const busy = busyMode !== null;
  const [tplBusy, setTplBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  // Remember a created service ID if env save or deploy fails so retry won't duplicate it.
  const [createdService, setCreatedService] = useState<Service | null>(null);

  useEffect(() => {
    if (!open) return;
    detectReqIdRef.current++;
    setSourceType(initialSource);
    setName('');
    setNameTouched(false);
    setRepoUrl('');
    setBranch('main');
    setDockerfilePath('');
    setImage('');
    setBuildCommand('');
    setStartCommand('');
    setPort('');
    setPortDraft('');
    setHealthcheckPath('/');
    setPublicNetworking(true);
    setAutoDeploy(true);
    setCredsOpen(false);
    setShowSecret(false);
    setGitUsername('');
    setGitToken('');
    setRegistryServer('');
    setRegistryUsername('');
    setRegistryPassword('');
    setEnvRaw('');
    setDetecting(false);
    setDetected(null);
    setDetectErr('');
    setSuggestedImage(null);
    setSwitchedNotice('');
    setBusyMode(null);
    setErr('');
    setCreatedService(null);
  }, [open, initialSource]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (nameTouched || sourceType === 'template') return;
    const src = sourceType === 'repo' ? repoUrl : image;
    setName(suggestName(sourceType, src));
  }, [repoUrl, image, sourceType, nameTouched]);

  if (!open) return null;

  const directImageHint = sourceType === 'repo' ? detectDockerImageHint(repoUrl) : null;

  function applySuggestedImage(targetImage: string, targetPort?: number | null) {
    detectReqIdRef.current++;
    setDetecting(false);
    setSourceType('image');
    setImage(targetImage);
    setDockerfilePath('');
    setBuildCommand('');
    if (targetPort && !port.trim()) {
      setPort(String(targetPort));
      setPortDraft(String(targetPort));
    }
    if (!nameTouched) setName(suggestName('image', targetImage));
    setSuggestedImage(null);
    setSwitchedNotice(`Switched to Docker Image "${targetImage}". Review options below before deploying.`);
  }

  async function detect() {
    if (sourceType === 'template') return;
    const effectiveRepoUrl = repoUrl.trim();
    if (sourceType === 'repo' && !effectiveRepoUrl) return;
    if (sourceType === 'image' && !image.trim()) return;
    const reqId = ++detectReqIdRef.current;
    setDetectErr('');
    setSwitchedNotice('');
    setSuggestedImage(null);
    setDetecting(true);
    try {
      const r = await api<DetectResult>('/detect', {
        method: 'POST',
        body:
          sourceType === 'repo'
            ? {
                sourceType: 'repo',
                repoUrl: effectiveRepoUrl,
                branch: branch.trim() || undefined,
                gitUsername: gitUsername.trim() || undefined,
                gitToken: gitToken.trim() || undefined,
              }
            : { sourceType: 'image', image: image.trim() },
      });
      if (reqId !== detectReqIdRef.current) return;
      setDetected(r);
      if (sourceType === 'repo' && r.kind === 'image' && r.image) {
        setSuggestedImage({
          image: r.image,
          port: r.port,
          reason: r.notes[0] || `Found Docker image reference "${r.image}".`,
        });
        return;
      }
      if (r.branch) setBranch(r.branch);
      if (r.dockerfile && !dockerfilePath.trim()) setDockerfilePath(r.dockerfile);
      if (r.buildCommand && !buildCommand.trim()) setBuildCommand(r.buildCommand);
      if (r.startCommand && !startCommand.trim()) setStartCommand(r.startCommand);
      if (r.port && !port.trim() && !portDraft.trim()) {
        setPort(String(r.port));
        setPortDraft(String(r.port));
      }
    } catch (e: any) {
      if (reqId !== detectReqIdRef.current) return;
      setDetectErr(e.message || 'Detection failed');
    } finally {
      if (reqId === detectReqIdRef.current) setDetecting(false);
    }
  }

  async function deployTemplate(tpl: TemplateInfo) {
    setTplBusy(tpl.id);
    setErr('');
    try {
      const res = await api<{ service: Service; deployment: { id: string } }>(
        `/projects/${projectId}/templates`,
        {
          method: 'POST',
          body: { type: tpl.id, environmentId, posX: initialPos.x, posY: initialPos.y },
        }
      );
      onCreated(res.service, res.deployment?.id);
      onClose();
    } catch (e: any) {
      setErr(e.message || 'Failed to deploy template');
    } finally {
      setTplBusy(null);
    }
  }

  async function submitService(deployNow: boolean) {
    if (sourceType === 'template') return;
    setErr('');
    if (sourceType === 'repo' && !repoUrl.trim()) {
      setErr('Enter a Git repository URL');
      return;
    }
    if (sourceType === 'image' && !image.trim()) {
      setErr('Enter a Docker image reference');
      return;
    }
    const effectivePortRaw = portDraft.trim() || port.trim();
    if (effectivePortRaw) {
      const p = Number(effectivePortRaw);
      if (!Number.isInteger(p) || p < 1 || p > 65535) {
        setErr('Port must be a number between 1 and 65535');
        return;
      }
      if (port !== String(p)) setPort(String(p));
    }

    setBusyMode(deployNow ? 'deploy' : 'create');
    try {
      const svc =
        createdService ||
        (await api<Service>(`/projects/${projectId}/services`, {
          method: 'POST',
          body: {
            sourceType,
            name: name.trim() || undefined,
            repoUrl: sourceType === 'repo' ? repoUrl.trim() : undefined,
            branch: sourceType === 'repo' ? branch.trim() || 'main' : undefined,
            dockerfilePath: sourceType === 'repo' ? dockerfilePath.trim() || undefined : undefined,
            image: sourceType === 'image' ? image.trim() : undefined,
            buildCommand: buildCommand.trim() || undefined,
            startCommand: startCommand.trim() || undefined,
            port: effectivePortRaw ? Number(effectivePortRaw) : undefined,
            healthcheckPath: healthcheckPath.trim() || '/',
            publicNetworking,
            autoDeploy,
            gitUsername: sourceType === 'repo' ? gitUsername.trim() || undefined : undefined,
            gitToken: sourceType === 'repo' ? gitToken.trim() || undefined : undefined,
            registryServer: sourceType === 'image' ? registryServer.trim() || undefined : undefined,
            registryUsername: sourceType === 'image' ? registryUsername.trim() || undefined : undefined,
            registryPassword: sourceType === 'image' ? registryPassword || undefined : undefined,
            posX: initialPos.x,
            posY: initialPos.y,
          },
        }));
      if (!createdService) setCreatedService(svc);

      if (envRaw.trim()) {
        await api(`/services/${svc.id}/variables`, {
          method: 'PUT',
          body: { environmentId, raw: envRaw },
        });
      }

      if (deployNow) {
        const dep = await api<{ id: string }>(`/services/${svc.id}/deploy`, {
          method: 'POST',
          body: { environmentId },
        });
        onCreated(svc, dep.id);
      } else {
        onCreated(svc);
      }
      onClose();
    } catch (e: any) {
      setErr(e.message || 'Failed to create or deploy service');
    } finally {
      setBusyMode(null);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void submitService(true);
  }

  return (
    <div
      className="animate-fade-in fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-2 backdrop-blur-sm sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New service"
        onClick={(e) => e.stopPropagation()}
        className="animate-pop-in glass flex max-h-[92dvh] w-full max-w-[620px] flex-col overflow-hidden rounded-[20px]"
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div>
            <h2 className="font-display text-[18px] font-semibold tracking-[-0.025em] text-white">
              Add a service
            </h2>
            <p className="mt-0.5 text-[12px] text-ink-400">
              Configure your options first, then create or deploy when ready
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-[9px] text-ink-400 transition hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Source tabs */}
        <div className="border-b border-white/[0.08] bg-ink-950/45 px-5 py-2.5">
          <div className="grid grid-cols-3 gap-1.5 rounded-[12px] border border-white/[0.08] bg-ink-950/90 p-1 text-[12px]">
            {[
              { id: 'repo' as const, label: 'Git Repo', icon: GitBranch },
              { id: 'image' as const, label: 'Docker Image', icon: Box },
              { id: 'template' as const, label: 'Templates', icon: Sparkles },
            ].map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    detectReqIdRef.current++;
                    setDetecting(false);
                    setSourceType(tab.id);
                    setDetected(null);
                    setDetectErr('');
                    setSuggestedImage(null);
                    setSwitchedNotice('');
                    setErr('');
                  }}
                  className={`flex h-8 items-center justify-center gap-1.5 rounded-[8px] font-medium transition-all duration-200 ${
                    sourceType === tab.id
                      ? 'bg-white text-ink-950 font-semibold shadow-[0_2px_10px_rgba(255,255,255,0.2)]'
                      : 'text-ink-400 hover:bg-white/[0.04] hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" /> {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {sourceType === 'template' ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {templates.map((t) => (
                <button
                  key={t.id}
                  disabled={tplBusy !== null}
                  onClick={() => void deployTemplate(t)}
                  className="group flex flex-col rounded-[14px] border border-white/[0.09] bg-ink-900/70 p-3.5 text-left transition hover:border-white/25 hover:bg-ink-800/80 disabled:opacity-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-[9px] border border-white/10 bg-ink-850 text-white">
                        {t.category === 'database' ? (
                          <Database className="h-4 w-4" />
                        ) : t.publicNetworking ? (
                          <Globe className="h-4 w-4" />
                        ) : (
                          <HardDrive className="h-4 w-4" />
                        )}
                      </span>
                      <div>
                        <div className="font-display text-[13.5px] font-semibold text-white">{t.label}</div>
                        <div className="font-mono text-[10px] text-ink-500">:{t.port}</div>
                      </div>
                    </div>
                    {tplBusy === t.id && (
                      <Loader2 className="h-4 w-4 animate-spin text-white" />
                    )}
                  </div>
                  <p className="mt-2 line-clamp-2 text-[11.5px] leading-relaxed text-ink-400">
                    {t.description}
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <form
              id="new-svc-form"
              onSubmit={submit}
              onKeyDown={(e) => {
                // Prevent accidental Enter / mobile "Go" key from deploying before the user fills other options.
                if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') {
                  e.preventDefault();
                }
              }}
              className="space-y-4"
            >
              {sourceType === 'repo' ? (
                <>
                  <div>
                    <label className="mb-1.5 block text-[12px] font-medium text-ink-400">
                      Repository URL
                    </label>
                    <input
                      autoFocus
                      value={repoUrl}
                      onChange={(e) => {
                        setRepoUrl(e.target.value);
                        setSuggestedImage(null);
                      }}
                      placeholder="https://github.com/org/repo"
                      className="h-10 w-full rounded-[11px] border border-white/12 bg-ink-950/70 px-3 text-[13px] text-ink-100 placeholder-ink-500 transition focus:border-white/50"
                    />
                    {directImageHint && (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-info-400/25 bg-info-950/50 px-3 py-2 text-[11.5px] text-info-200">
                        <span className="min-w-0 truncate">
                          Looks like a Docker image: <code className="font-mono text-white">{directImageHint}</code>
                        </span>
                        <button
                          type="button"
                          onClick={() => applySuggestedImage(directImageHint)}
                          className="shrink-0 rounded-[7px] border border-info-300/35 bg-info-950 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-info-400/20"
                        >
                          Use Docker Image tab
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[12px] font-medium text-ink-400">Branch</label>
                      <input
                        value={branch}
                        onChange={(e) => setBranch(e.target.value)}
                        placeholder="main"
                        className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-900 px-3 text-[13px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12px] font-medium text-ink-400">
                        Dockerfile path (optional)
                      </label>
                      <input
                        value={dockerfilePath}
                        onChange={(e) => setDockerfilePath(e.target.value)}
                        placeholder="Dockerfile"
                        className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-900 px-3 text-[13px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-ink-400">
                    Image reference
                  </label>
                  <input
                    autoFocus
                    value={image}
                    onChange={(e) => setImage(e.target.value)}
                    placeholder="ghcr.io/org/app:latest or traefik/whoami"
                    className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-900 px-3 font-mono text-[12.5px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                  />
                </div>
              )}

              {/* Credentials (optional, encrypted at rest) */}
              <div className="rounded-[12px] border border-ink-700 bg-ink-900/60">
                <button
                  type="button"
                  onClick={() => setCredsOpen((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                >
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-3.5 w-3.5 text-ink-300" />
                    <div>
                      <div className="text-[12px] font-medium text-ink-200">
                        {sourceType === 'repo'
                          ? 'Git credentials (optional)'
                          : 'Docker registry credentials (optional)'}
                      </div>
                      <div className="text-[11px] text-ink-500">
                        {sourceType === 'repo'
                          ? 'For private GitHub, GitLab, Bitbucket, or custom HTTPS repos'
                          : 'For private GHCR, Docker Hub, or custom registry images'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {(sourceType === 'repo' ? Boolean(gitToken) : Boolean(registryPassword)) && (
                      <span className="rounded-full border border-ok-900 bg-ok-950 px-2 py-0.5 text-[10px] font-medium text-ok-300">
                        Set
                      </span>
                    )}
                    <ChevronDown
                      className={`h-4 w-4 text-ink-500 transition ${credsOpen ? 'rotate-180' : ''}`}
                    />
                  </div>
                </button>
                {credsOpen && (
                  <div className="space-y-3 border-t border-ink-700/70 p-3.5">
                    {sourceType === 'repo' ? (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11.5px] text-ink-400">
                            Username (optional)
                          </label>
                          <input
                            value={gitUsername}
                            onChange={(e) => setGitUsername(e.target.value)}
                            placeholder="x-access-token / oauth2"
                            autoComplete="off"
                            className="h-9 w-full rounded-[9px] border border-ink-700 bg-ink-950 px-2.5 text-[12px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] text-ink-400">
                            Personal access token
                          </label>
                          <div className="relative">
                            <input
                              type={showSecret ? 'text' : 'password'}
                              value={gitToken}
                              onChange={(e) => setGitToken(e.target.value)}
                              placeholder="ghp_... / glpat-..."
                              autoComplete="new-password"
                              className="h-9 w-full rounded-[9px] border border-ink-700 bg-ink-950 pl-2.5 pr-9 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                            />
                            <button
                              type="button"
                              onClick={() => setShowSecret((v) => !v)}
                              aria-label={showSecret ? 'Hide token' : 'Show token'}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-500 hover:text-ink-200"
                            >
                              {showSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div>
                          <label className="mb-1 block text-[11.5px] text-ink-400">
                            Registry server (optional)
                          </label>
                          <input
                            value={registryServer}
                            onChange={(e) => setRegistryServer(e.target.value)}
                            placeholder="Auto from image (e.g. ghcr.io)"
                            autoComplete="off"
                            className="h-9 w-full rounded-[9px] border border-ink-700 bg-ink-950 px-2.5 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                          />
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11.5px] text-ink-400">Username</label>
                            <input
                              value={registryUsername}
                              onChange={(e) => setRegistryUsername(e.target.value)}
                              placeholder="docker / github username"
                              autoComplete="off"
                              className="h-9 w-full rounded-[9px] border border-ink-700 bg-ink-950 px-2.5 text-[12px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11.5px] text-ink-400">
                              Password / Access token
                            </label>
                            <div className="relative">
                              <input
                                type={showSecret ? 'text' : 'password'}
                                value={registryPassword}
                                onChange={(e) => setRegistryPassword(e.target.value)}
                                placeholder="ghp_... / dckr_pat_..."
                                autoComplete="new-password"
                                className="h-9 w-full rounded-[9px] border border-ink-700 bg-ink-950 pl-2.5 pr-9 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                              />
                              <button
                                type="button"
                                onClick={() => setShowSecret((v) => !v)}
                                aria-label={showSecret ? 'Hide password' : 'Show password'}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-500 hover:text-ink-200"
                              >
                                {showSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                    <p className="text-[10.5px] text-ink-500">
                      Encrypted with AES-256-GCM at rest and automatically redacted from build logs.
                    </p>
                  </div>
                )}
              </div>

              {/* Auto-detect panel */}
              <div className="rounded-[12px] border border-ink-700 bg-ink-900/60 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[12px] font-medium text-ink-200">
                      Language / runtime detection
                    </div>
                    <div className="text-[11px] text-ink-500">
                      Inspect source to pre-fill port, Dockerfile, and commands
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={
                      detecting || (sourceType === 'repo' ? !repoUrl.trim() : !image.trim())
                    }
                    onClick={() => void detect()}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-ink-700 bg-ink-800 px-3 text-[12px] font-medium text-ink-100 transition hover:bg-ink-750 disabled:opacity-40"
                  >
                    {detecting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-brand-300" />
                    )}
                    {detected ? 'Re-detect' : 'Detect'}
                  </button>
                </div>
                {detectErr && <p className="mt-2 text-[11.5px] text-err-300">{detectErr}</p>}
                {switchedNotice && (
                  <p className="mt-2 rounded-[8px] border border-info-400/25 bg-info-950/50 px-2.5 py-1.5 text-[11.5px] text-info-200">
                    {switchedNotice}
                  </p>
                )}
                {detected && (
                  <div className="mt-2.5 space-y-1 border-t border-ink-700/70 pt-2.5 text-[11.5px]">
                    <div className="flex items-center gap-2 text-ok-300">
                      <span className="font-semibold">{detected.label}</span>
                      {detected.port && (
                        <span className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[10px] text-ink-300">
                          port {detected.port}
                        </span>
                      )}
                      {detected.branch && (
                        <span className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[10px] text-ink-300">
                          {detected.branch}
                        </span>
                      )}
                    </div>
                    {detected.evidence.map((line, i) => (
                      <div key={i} className="text-ink-400">
                        • {line}
                      </div>
                    ))}
                    {detected.notes.map((line, i) => (
                      <div key={`n-${i}`} className="text-ink-500">
                        {line}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Service Name + Port */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-[12px] font-medium text-ink-400">
                    Service name
                  </label>
                  <input
                    value={name}
                    onChange={(e) => {
                      setNameTouched(true);
                      setName(e.target.value);
                    }}
                    placeholder="my-service"
                    className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-900 px-3 text-[13px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                  />
                </div>
                <div>
                  <label className="mb-1.5 flex items-center justify-between text-[12px] font-medium text-ink-400">
                    <span>Port</span>
                    <span className={`font-mono text-[10px] ${port ? 'text-ok-400' : 'text-ink-500'}`}>
                      {port ? `set: ${port}` : 'NULL'}
                    </span>
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      inputMode="numeric"
                      value={portDraft}
                      onChange={(e) => {
                        const v = e.target.value;
                        setPortDraft(v);
                        if (!v.trim()) setPort('');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const raw = portDraft.trim();
                          if (!raw) {
                            setPort('');
                            return;
                          }
                          const n = Number(raw);
                          if (!Number.isInteger(n) || n < 1 || n > 65535) {
                            setErr('Port must be a number between 1 and 65535');
                            return;
                          }
                          setErr('');
                          setPort(String(n));
                        }
                      }}
                      placeholder="None"
                      className="h-10 min-w-0 flex-1 rounded-[10px] border border-ink-700 bg-ink-900 px-3 font-mono text-[13px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const raw = portDraft.trim();
                        if (!raw) {
                          setPort('');
                          setErr('');
                          return;
                        }
                        const n = Number(raw);
                        if (!Number.isInteger(n) || n < 1 || n > 65535) {
                          setErr('Port must be a number between 1 and 65535');
                          return;
                        }
                        setErr('');
                        setPort(String(n));
                      }}
                      className={`h-10 shrink-0 rounded-[10px] border px-2.5 text-[11.5px] font-semibold transition ${
                        port && port === portDraft.trim()
                          ? 'border-ok-400/50 bg-ok-950/70 text-ok-300'
                          : 'border-ink-700 bg-ink-800 text-ink-200 hover:bg-ink-750 hover:text-ink-100'
                      }`}
                    >
                      {port && port === portDraft.trim() ? 'OK ✓' : 'OK'}
                    </button>
                    {(port || portDraft) && (
                      <button
                        type="button"
                        title="Clear port (NULL)"
                        aria-label="Clear port"
                        onClick={() => {
                          setPortDraft('');
                          setPort('');
                        }}
                        className="flex h-10 w-8 shrink-0 items-center justify-center rounded-[10px] border border-ink-700 bg-ink-900 text-ink-500 hover:border-err-400/40 hover:text-err-300"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Build / Start / Health */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-ink-400">
                    Build command (optional)
                  </label>
                  <input
                    value={buildCommand}
                    onChange={(e) => setBuildCommand(e.target.value)}
                    placeholder="npm run build"
                    className="h-9 w-full rounded-[10px] border border-ink-700 bg-ink-900 px-3 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-ink-400">
                    Start command (optional)
                  </label>
                  <input
                    value={startCommand}
                    onChange={(e) => setStartCommand(e.target.value)}
                    placeholder="npm start"
                    className="h-9 w-full rounded-[10px] border border-ink-700 bg-ink-900 px-3 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-ink-400">
                    Health check path
                  </label>
                  <input
                    value={healthcheckPath}
                    onChange={(e) => setHealthcheckPath(e.target.value)}
                    placeholder="/"
                    className="h-9 w-full rounded-[10px] border border-ink-700 bg-ink-900 px-3 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                  />
                </div>
                <div className="flex flex-col justify-end gap-2 pb-1">
                  <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-300">
                    <input
                      type="checkbox"
                      checked={publicNetworking}
                      onChange={(e) => setPublicNetworking(e.target.checked)}
                      className="h-3.5 w-3.5 accent-brand-500"
                    />
                    Public HTTP domain (Traefik)
                  </label>
                  {sourceType === 'repo' && (
                    <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-300">
                      <input
                        type="checkbox"
                        checked={autoDeploy}
                        onChange={(e) => setAutoDeploy(e.target.checked)}
                        className="h-3.5 w-3.5 accent-brand-500"
                      />
                      Auto-deploy on Git push (webhook)
                    </label>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-ink-400">
                  Environment variables (.env, optional)
                </label>
                <textarea
                  value={envRaw}
                  onChange={(e) => setEnvRaw(e.target.value)}
                  rows={3}
                  placeholder={'NODE_ENV=production\nDATABASE_URL=${{postgres.DATABASE_URL}}'}
                  className="w-full rounded-[11px] border border-white/12 bg-ink-950/70 p-3 font-mono text-[12px] text-ink-100 placeholder-ink-500 transition focus:border-white/50"
                />
              </div>
            </form>
          )}

          {err && (
            <p
              role="alert"
              className="mt-3 rounded-[10px] border border-err-400/30 bg-err-950 px-3 py-2 text-[12px] text-err-300"
            >
              {err}
              {createdService && (
                <span className="mt-1 block text-ink-300">
                  Service “{createdService.name}” was created — clicking retry will update its variables and deploy it instead of creating a duplicate.
                </span>
              )}
            </p>
          )}
        </div>

        {sourceType !== 'template' && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/[0.08] bg-ink-950/55 px-5 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-[10px] border border-white/12 bg-ink-800/80 px-3.5 text-[12.5px] font-medium text-ink-200 transition hover:bg-ink-750"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void submitService(false)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-white/18 bg-white/[0.06] px-3.5 text-[12.5px] font-medium text-white transition hover:bg-white/[0.12] disabled:opacity-45"
            >
              {busyMode === 'create' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {createdService ? 'Save only' : 'Create only'}
            </button>
            <button
              type="submit"
              form="new-svc-form"
              disabled={busy}
              className="btn-primary btn-sheen inline-flex h-9 items-center gap-2 rounded-[10px] px-4 text-[12.5px] font-semibold text-ink-950 disabled:opacity-45"
            >
              {busyMode === 'deploy' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {createdService ? 'Retry deploy' : 'Create & deploy'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
