import { FormEvent, useEffect, useState } from 'react';
import { Box, GitBranch, X } from 'lucide-react';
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

const FIELD =
  'h-10 w-full rounded-md border border-ink-700 bg-ink-800 px-3 text-[13px] text-ink-100 placeholder-ink-500 transition-colors focus:border-brand-400';
const FIELD_MONO = `${FIELD} font-mono text-[12px]`;
const LABEL = 'mb-1.5 block text-[12px] font-medium text-ink-300';

export default function NewServiceModal({ open, initialMode, projectId, environmentId, nextPos, onClose, onCreated }: Props) {
  const [mode, setMode] = useState<'image' | 'repo'>(initialMode);
  const [name, setName] = useState('');
  const [image, setImage] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [dockerfilePath, setDockerfilePath] = useState('');
  const [port, setPort] = useState('');
  const [autoDeploy, setAutoDeploy] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setName('');
      setImage('');
      setRepoUrl('');
      setBranch('main');
      setDockerfilePath('');
      setPort('');
      setAutoDeploy(true);
      setError('');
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

  if (!open) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body: any = {
        name: name.trim() || undefined,
        sourceType: mode,
        port: port ? Number(port) : undefined,
        autoDeploy,
        posX: nextPos.x,
        posY: nextPos.y,
      };
      if (mode === 'image') body.image = image.trim();
      else {
        body.repoUrl = repoUrl.trim();
        body.branch = branch.trim() || 'main';
        body.dockerfilePath = dockerfilePath.trim() || undefined;
      }
      const service = await api(`/projects/${projectId}/services`, { method: 'POST', body });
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
      <form onSubmit={submit} className="animate-pop-in max-h-[92dvh] w-full max-w-[520px] overflow-y-auto rounded-[14px] border border-ink-700 bg-ink-850 shadow-[0_24px_80px_rgba(5,3,12,0.65)]">
        <div className="flex items-center justify-between border-b border-ink-800 px-4 py-4 sm:px-5">
          <h2 className="text-[15px] font-semibold text-ink-100">Add a service</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-4 p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
              <span>
                <span className="block text-[13px] font-medium">Docker Image</span>
                <span className="block text-[11px] text-ink-500">Deploy by image name</span>
              </span>
            </button>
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
              <span>
                <span className="block text-[13px] font-medium">Git Repository</span>
                <span className="block text-[11px] text-ink-500">Build from repo</span>
              </span>
            </button>
          </div>

          <div>
            <label className={LABEL}>
              Service name <span className="font-normal text-ink-500">(optional)</span>
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={mode === 'image' ? 'e.g. whoami' : 'e.g. api'}
              className={FIELD}
            />
          </div>

          {mode === 'image' ? (
            <div>
              <label className={LABEL}>Image</label>
              <input
                required
                value={image}
                onChange={(e) => setImage(e.target.value)}
                placeholder="e.g. traefik/whoami:latest or ghcr.io/org/app:tag"
                className={`${FIELD_MONO} placeholder-ink-500`}
              />
            </div>
          ) : (
            <>
              <div>
                <label className={LABEL}>Repository URL</label>
                <input
                  required
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="https://github.com/org/repo.git"
                  className={`${FIELD_MONO} placeholder-ink-500`}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={LABEL}>Branch</label>
                  <input
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="main"
                    className={FIELD_MONO}
                  />
                </div>
                <div>
                  <label className={LABEL}>
                    Dockerfile path <span className="font-normal text-ink-500">(optional)</span>
                  </label>
                  <input
                    value={dockerfilePath}
                    onChange={(e) => setDockerfilePath(e.target.value)}
                    placeholder="Dockerfile"
                    className={`${FIELD_MONO} placeholder-ink-500`}
                  />
                </div>
              </div>
              <p className="text-[11px] leading-4 text-ink-500">
                No Dockerfile? Leave empty to build automatically (Nixpacks, with a built-in zero-config fallback).
              </p>
            </>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL}>
                Port <span className="font-normal text-ink-500">(auto-detected)</span>
              </label>
              <input
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                placeholder="3000"
                className={`${FIELD_MONO} placeholder-ink-500`}
              />
            </div>
            <label className="flex items-end gap-2 pb-2.5 text-[12px] text-ink-300">
              <input
                type="checkbox"
                checked={autoDeploy}
                onChange={(e) => setAutoDeploy(e.target.checked)}
                className="h-4 w-4 accent-brand-500"
              />
              Auto-deploy on push (webhook)
            </label>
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
            className="btn-primary h-9 rounded-[10px] px-4 text-[13px] font-semibold text-white disabled:opacity-50"
          >
            {busy ? 'Creating…' : 'Create & deploy'}
          </button>
        </div>
      </form>
    </div>
  );
}
