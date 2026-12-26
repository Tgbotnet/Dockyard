import { FormEvent, useEffect, useRef, useState } from 'react';
import { Box, CheckCircle2, GitBranch, Loader2, X, Zap } from 'lucide-react';
import { api } from '../api';

interface Props {
  open: boolean;
  initialMode: 'image' | 'repo';
  projectId: string;
  environmentId: string;
  nextPos: { x: number; y: number };
  onClose: () => void;
  onCreated: (service: any) => void;
}

interface DetectResult {
  branch?: string | null;
  runtime: string;
  label: string;
  dockerfile: string | null;
  buildCommand: string | null;
  startCommand: string | null;
  port: number | null;
  evidence: string[];
  notes: string[];
}


/** Derive a service name from a repo URL or image reference. */
function suggestName(source: string): string {
  if (!source.trim()) return '';
  // Strip a trailing /, any @digest, and the :tag — keep the image or repo name.
  const trimmed = source.trim().replace(/\/+$/, '').split('@')[0];
  const withoutTag = trimmed.replace(/:[^/]*$/, '');
  const last = withoutTag.split('/').filter(Boolean).pop() || '';
  const base = last.replace(/\.git$/i, '').replace(/[^A-Za-z0-9-]+/g, '-');
  return base.toLowerCase().replace(/^-+|-+$/g, '').slice(0, 32);
}

const FIELD =
  'h-10 w-full rounded-md border border-ink-700 bg-ink-800 px-3 text-[13px] text-ink-100 placeholder-ink-500 transition-colors focus:border-brand-400';
const FIELD_MONO = `${FIELD} font-mono text-[12px]`;
const LABEL = 'mb-1.5 block text-[12px] font-medium text-ink-300';

export default function NewServiceModal({
  open,
  initialMode,
  projectId,
  environmentId,
  nextPos,
  onClose,
  onCreated,
}: Props) {
  const [mode, setMode] = useState<'image' | 'repo'>(initialMode);
  const [name, setName] = useState('');
  const [image, setImage] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [dockerfilePath, setDockerfilePath] = useState('');
  const [buildCommand, setBuildCommand] = useState('');
  const [startCommand, setStartCommand] = useState('');
  const [port, setPort] = useState('');
  const [healthcheckPath, setHealthcheckPath] = useState('/');
  const [envRaw, setEnvRaw] = useState('');
  const [autoDeploy, setAutoDeploy] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [detecting, setDetecting] = useState(false);
  const [detected, setDetected] = useState<DetectResult | null>(null);
  const [detectError, setDetectError] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const detectSeq = useRef(0);

  // Auto-name the service from the repo (or image) until the user types their own name.
  const suggested = mode === 'image' ? suggestName(image) : suggestName(repoUrl);
  useEffect(() => {
    if (!nameTouched && suggested) setName(suggested);
  }, [suggested, nameTouched]);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setName('');
      setImage('');
      setRepoUrl('');
      setBranch('main');
      setDockerfilePath('');
      setBuildCommand('');
      setStartCommand('');
      setPort('');
      setHealthcheckPath('/');
      setEnvRaw('');
      setAutoDeploy(true);
      setError('');
      setDetected(null);
      setDetectError('');
      setNameTouched(false);
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  /** Ask the server to inspect the repo or image and fill in what it finds. */
  async function runDetect() {
    const seq = ++detectSeq.current;
    setDetecting(true);
    setDetectError('');
    setDetected(null);
    try {
      const body =
        mode === 'image'
          ? { sourceType: 'image', image: image.trim() }
          : { sourceType: 'repo', repoUrl: repoUrl.trim(), branch: branch.trim() || 'main' };
      const r = await api<DetectResult>('/detect', { method: 'POST', body });
      if (seq !== detectSeq.current) return;
      setDetected(r);
      if ((r as any).branch && (r as any).branch !== (branch.trim() || 'main')) {
        setBranch((r as any).branch);
      }
      if (r.dockerfile) setDockerfilePath(r.dockerfile);
      if (r.buildCommand && !buildCommand) setBuildCommand(r.buildCommand);
      if (r.startCommand && !startCommand) setStartCommand(r.startCommand);
      if (r.port && !port) setPort(String(r.port));
    } catch (err: any) {
      if (seq !== detectSeq.current) return;
      setDetectError(err.message || 'Detection failed');
    } finally {
      if (seq === detectSeq.current) setDetecting(false);
    }
  }

  if (!open) return null;

  const canDetect = mode === 'image' ? Boolean(image.trim()) : Boolean(repoUrl.trim());


  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body: any = {
        name: name.trim() || undefined,
        sourceType: mode,
        port: port ? Number(port) : undefined,
        healthcheckPath: healthcheckPath.trim() || '/',
        autoDeploy,
        posX: nextPos.x,
        posY: nextPos.y,
      };
      if (mode === 'image') body.image = image.trim();
      else {
        body.repoUrl = repoUrl.trim();
        body.branch = branch.trim() || 'main';
        body.dockerfilePath = dockerfilePath.trim() || undefined;
        body.buildCommand = buildCommand.trim() || undefined;
        body.startCommand = startCommand.trim() || undefined;
      }
      const service = await api(`/projects/${projectId}/services`, { method: 'POST', body });
      if (envRaw.trim()) {
        await api(`/services/${service.id}/variables`, {
          method: 'PUT',
          body: { environmentId, raw: envRaw },
        });
      }
      await api(`/services/${service.id}/deploy`, { method: 'POST', body: { environmentId } });
      onCreated(service);
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-[3px] sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={submit}
        className="animate-pop-in max-h-[92dvh] w-full max-w-[560px] overflow-y-auto rounded-[14px] border border-ink-700 bg-ink-850 shadow-[0_24px_80px_rgba(5,3,12,0.65)]"
      >
        <div className="flex items-center justify-between border-b border-ink-800 px-4 py-4 sm:px-5">
          <div>
            <h2 className="text-[15px] font-semibold text-ink-100">Create a new service</h2>
            <p className="mt-0.5 text-[11px] text-ink-500">Pick a source, then deploy it into this project.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1 text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-4 p-4 sm:p-5">
          {/* Source picker */}
          <div>
            <div className={LABEL}>Source</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setMode('repo')}
                className={`flex items-center gap-2.5 rounded-lg border px-3 py-3 text-left transition-colors ${
                  mode === 'repo'
                    ? 'border-brand-400 bg-ink-800 text-ink-100'
                    : 'border-ink-700 bg-ink-900 text-ink-300 hover:border-ink-600'
                }`}
              >
                <GitBranch size={16} className={mode === 'repo' ? 'text-brand-300' : 'text-ink-400'} />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium">Public Git repository</span>
                  <span className="block truncate text-[11px] text-ink-500">Build from a repo URL</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => setMode('image')}
                className={`flex items-center gap-2.5 rounded-lg border px-3 py-3 text-left transition-colors ${
                  mode === 'image'
                    ? 'border-brand-400 bg-ink-800 text-ink-100'
                    : 'border-ink-700 bg-ink-900 text-ink-300 hover:border-ink-600'
                }`}
              >
                <Box size={16} className={mode === 'image' ? 'text-brand-300' : 'text-ink-400'} />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium">Existing image</span>
                  <span className="block truncate text-[11px] text-ink-500">Deploy by image name</span>
                </span>
              </button>
            </div>
          </div>

          <div>
            <label className={LABEL} htmlFor="svc-name">
              Name <span className="font-normal text-ink-500">(optional — defaults to the repo name)</span>
            </label>
            <input
              id="svc-name"
              value={name}
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value);
              }}
              placeholder={mode === 'image' ? 'e.g. whoami' : 'e.g. api'}
              className={FIELD}
            />
          </div>

          {mode === 'image' ? (
            <div>
              <label className={LABEL} htmlFor="svc-image">
                Image URL
              </label>
              <input
                id="svc-image"
                required
                value={image}
                onChange={(e) => setImage(e.target.value)}
                placeholder="docker.io/library/nginx:latest"
                className={`${FIELD_MONO} placeholder-ink-500`}
              />
              <p className="mt-1.5 text-[11px] leading-4 text-ink-500">
                Any public registry image. Dockyard pulls it and reads the exposed port.
              </p>
            </div>
          ) : (
            <>
              <div>
                <label className={LABEL} htmlFor="svc-repo">
                  Repository URL
                </label>
                <input
                  id="svc-repo"
                  required
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="https://github.com/org/repo.git"
                  className={`${FIELD_MONO} placeholder-ink-500`}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={LABEL} htmlFor="svc-branch">
                    Branch
                  </label>
                  <input
                    id="svc-branch"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="main"
                    className={FIELD_MONO}
                  />
                </div>
                <div>
                  <label className={LABEL} htmlFor="svc-dockerfile">
                    Dockerfile path <span className="font-normal text-ink-500">(optional)</span>
                  </label>
                  <input
                    id="svc-dockerfile"
                    value={dockerfilePath}
                    onChange={(e) => setDockerfilePath(e.target.value)}
                    placeholder="Dockerfile"
                    className={`${FIELD_MONO} placeholder-ink-500`}
                  />
                </div>
              </div>
            </>
          )}

          {/* Auto-detect */}
          <div className="rounded-[10px] border border-ink-700 bg-ink-900 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-medium text-ink-200">
                <Zap size={13} className="text-brand-300" /> Language / runtime
                <span className="text-ink-500">— auto-detected</span>
              </div>
              <button
                type="button"
                onClick={runDetect}
                disabled={!canDetect || detecting}
                className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-ink-700 bg-ink-800 px-2.5 text-[11px] text-ink-200 transition-colors duration-150 hover:border-ink-600 hover:text-ink-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {detecting ? <Loader2 size={11} className="spin-slow" /> : <Zap size={11} />}
                {detecting ? 'Detecting…' : detected ? 'Re-detect' : 'Detect'}
              </button>
            </div>

            {detectError && <p className="mt-2 text-[11px] text-err-300">{detectError}</p>}

            {detected && (
              <div className="animate-fade-in mt-3 space-y-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={13} className="text-ok-400" />
                  <span className="text-[12px] font-medium text-ink-100">{detected.label}</span>
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-500">
                    {detected.runtime}
                  </span>
                </div>
                {detected.evidence.length > 0 && (
                  <ul className="space-y-0.5 pl-5 text-[11px] text-ink-400">
                    {detected.evidence.map((e, i) => (
                      <li key={i} className="list-disc">
                        {e}
                      </li>
                    ))}
                  </ul>
                )}
                {detected.notes.length > 0 && (
                  <p className="text-[11px] text-ink-500">{detected.notes[0]}</p>
                )}
              </div>
            )}

            {!detected && !detecting && (
              <p className="mt-2 text-[11px] leading-4 text-ink-500">
                {mode === 'image'
                  ? 'Enter an image URL, then detect to read its exposed port.'
                  : 'Enter a repository URL, then detect to fill in the runtime, build and start commands, and port.'}
              </p>
            )}
          </div>

          {/* Deploy options (Render-style) */}
          <div className="rounded-[10px] border border-ink-700 bg-ink-900 p-3">
            <div className="mb-3 text-[12px] font-medium text-ink-200">Deploy options</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={LABEL} htmlFor="svc-build">
                  Build command
                </label>
                <input
                  id="svc-build"
                  value={buildCommand}
                  onChange={(e) => setBuildCommand(e.target.value)}
                  placeholder="npm run build"
                  className={`${FIELD_MONO} placeholder-ink-500`}
                />
              </div>
              <div>
                <label className={LABEL} htmlFor="svc-start">
                  Start command
                </label>
                <input
                  id="svc-start"
                  value={startCommand}
                  onChange={(e) => setStartCommand(e.target.value)}
                  placeholder="npm start"
                  className={`${FIELD_MONO} placeholder-ink-500`}
                />
              </div>
              <div>
                <label className={LABEL} htmlFor="svc-port">
                  Port
                </label>
                <input
                  id="svc-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  placeholder="3000"
                  className={`${FIELD_MONO} placeholder-ink-500`}
                />
              </div>
              <div>
                <label className={LABEL} htmlFor="svc-health">
                  Health check path
                </label>
                <input
                  id="svc-health"
                  value={healthcheckPath}
                  onChange={(e) => setHealthcheckPath(e.target.value)}
                  placeholder="/"
                  className={`${FIELD_MONO} placeholder-ink-500`}
                />
              </div>
            </div>
            <div className="mt-3 border-t border-ink-800 pt-3">
              <label className={LABEL} htmlFor="svc-env">
                Environment variables <span className="font-normal text-ink-500">(.env, optional)</span>
              </label>
              <textarea
                id="svc-env"
                value={envRaw}
                onChange={(e) => setEnvRaw(e.target.value)}
                spellCheck={false}
                rows={4}
                placeholder={'DATABASE_URL=postgres://...\nNODE_ENV=production'}
                className="w-full resize-y rounded-md border border-ink-700 bg-ink-800 p-3 font-mono text-[11px] leading-relaxed text-ink-100 placeholder-ink-600 transition-colors focus:border-brand-400"
              />
              <p className="mt-1.5 text-[11px] leading-4 text-ink-500">
                Paste a .env file. One KEY=value per line; values are encrypted at rest.
              </p>
            </div>
            <div className="mt-3 border-t border-ink-800 pt-3">
              <div className="mb-2 text-[11px] text-ink-500">Auto-Deploy</div>
              <label className="flex items-start gap-2 text-[12px] text-ink-300">
                <input
                  type="checkbox"
                  checked={autoDeploy}
                  onChange={(e) => setAutoDeploy(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-brand-500"
                />
                <span>
                  On Commit
                  <span className="block text-[11px] text-ink-500">
                    Deploy automatically when you push to this branch.
                  </span>
                </span>
              </label>
            </div>
          </div>

          {error && (
            <div className="rounded-md border border-err-400/30 bg-err-950 px-3 py-2 text-[12px] text-err-300">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-ink-800 px-4 py-3.5 sm:px-5">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-[10px] border border-ink-700 px-3.5 text-[13px] text-ink-300 transition-colors duration-150 hover:border-ink-600 hover:text-ink-100"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="btn-sheen btn-primary h-9 rounded-[10px] px-4 text-[13px] font-semibold text-white disabled:opacity-50"
          >
            {busy ? 'Deploying…' : 'Create & deploy'}
          </button>
        </div>
      </form>
    </div>
  );
}
