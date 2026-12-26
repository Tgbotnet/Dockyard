import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Check, Globe, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { CanvasData } from '../types';
import { useToast } from './Toast';

const FIELD =
  'h-9 w-full rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12px] text-ink-100 placeholder-ink-500 transition-colors duration-150 focus:border-brand-400';
const BTN_PRIMARY =
  'btn-primary btn-sheen flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] px-3 text-[12px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40';
const BTN_GHOST =
  'flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] border border-ink-700 px-3 text-[12px] text-ink-300 transition-colors duration-150 hover:border-ink-600 hover:bg-ink-800 hover:text-ink-100 disabled:cursor-not-allowed disabled:opacity-40';
const LABEL = 'mb-1.5 block text-[12px] font-medium text-ink-400';

interface Props {
  data: CanvasData;
  onClose: () => void;
  onChanged: () => void;
  onSelectEnv: (envId: string) => void;
}

export default function ProjectSettings({ data, onClose, onChanged, onSelectEnv }: Props) {
  const navigate = useNavigate();
  const toast = useToast();
  const [name, setName] = useState(data.project.name);
  const [saving, setSaving] = useState(false);
  const [newEnv, setNewEnv] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => setName(data.project.name), [data.project.name]);
  const dirty = name.trim() !== '' && name.trim() !== data.project.name;

  async function rename() {
    if (!dirty) return;
    setSaving(true);
    try {
      await api(`/projects/${data.project.id}`, { method: 'PATCH', body: { name: name.trim() } });
      onChanged();
      toast.success('Project renamed.');
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function addEnv() {
    const clean = newEnv.trim();
    if (!clean) return;
    setCreating(true);
    try {
      const env = await api(`/projects/${data.project.id}/environments`, { method: 'POST', body: { name: clean } });
      setNewEnv('');
      onChanged();
      onSelectEnv(env.id);
      toast.success(`Environment "${env.name}" created.`);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function removeEnv(envId: string, envName: string) {
    if (!confirm(`Delete environment "${envName}"? Its deployments and variables will be removed.`)) return;
    try {
      await api(`/projects/${data.project.id}/environments/${envId}`, { method: 'DELETE' });
      onChanged();
      toast.success(`Environment "${envName}" deleted.`);
    } catch (err: any) {
      toast.error(err.message);
    }
  }

  async function removeProject() {
    if (
      !confirm(
        `Delete project "${data.project.name}"? Every service, container and volume in it will be removed. This cannot be undone.`
      )
    )
      return;
    try {
      await api(`/projects/${data.project.id}`, { method: 'DELETE' });
      toast.success('Project deleted.');
      navigate('/');
    } catch (err: any) {
      toast.error(err.message);
    }
  }

  return (
    <aside className="animate-slide-in-right fixed right-0 top-0 z-30 flex h-full w-full max-w-[520px] flex-col border-l border-ink-700 bg-ink-900 shadow-[-24px_0_60px_rgba(5,3,12,0.6)]">
      <div className="flex items-start justify-between gap-3 border-b border-ink-800 px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <h2 className="font-display text-[19px] font-semibold leading-7 tracking-[-0.015em] text-ink-100">
            Project settings
          </h2>
          <div className="truncate font-mono text-[11px] text-ink-500">{data.project.id}</div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close project settings"
          className="rounded-md p-1.5 text-ink-400 transition-colors duration-150 hover:bg-ink-800 hover:text-ink-100"
        >
          <X size={17} />
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
        <section className="rounded-[10px] border border-ink-800 bg-ink-850 p-4">
          <h3 className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-ink-100">
            <Pencil size={13} className="text-ink-400" /> General
          </h3>
          <label className={LABEL}>Project name</label>
          <div className="flex items-center gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void rename();
              }}
              className={FIELD}
              placeholder="Project name"
            />
            <button onClick={rename} disabled={saving || !dirty} className={BTN_PRIMARY}>
              <Check size={12} /> {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </section>

        <section className="rounded-[10px] border border-ink-800 bg-ink-850 p-4">
          <h3 className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-ink-100">
            <Globe size={13} className="text-ink-400" /> Environments
          </h3>
          <div className="space-y-2">
            {data.environments.map((env) => {
              const current = env.id === data.environment.id;
              return (
                <div
                  key={env.id}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${
                    current ? 'border-brand-400/40 bg-ink-800' : 'border-ink-800 bg-ink-900'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${current ? 'bg-ok-400' : 'bg-ink-500'}`} />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink-100">{env.name}</span>
                  {env.is_default ? (
                    <span className="shrink-0 rounded-md bg-ink-800 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-ink-500">
                      default
                    </span>
                  ) : (
                    <button
                      onClick={() => removeEnv(env.id, env.name)}
                      title="Delete environment"
                      className="rounded-md p-1.5 text-ink-500 transition-colors duration-150 hover:bg-err-950 hover:text-err-300"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                  {!current && (
                    <button
                      onClick={() => {
                        onSelectEnv(env.id);
                        onClose();
                      }}
                      className="rounded-md px-2 py-1 text-[11px] text-brand-300 transition-colors duration-150 hover:bg-ink-750"
                    >
                      Switch
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <input
              value={newEnv}
              onChange={(e) => setNewEnv(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void addEnv();
              }}
              placeholder="staging"
              className="h-8 flex-1 rounded-md border border-ink-700 bg-ink-800 px-2.5 font-mono text-[11px] text-ink-100 placeholder-ink-600 transition-colors focus:border-brand-400"
            />
            <button onClick={addEnv} disabled={creating || !newEnv.trim()} className={BTN_GHOST}>
              <Plus size={12} /> {creating ? 'Creating…' : 'Add environment'}
            </button>
          </div>
        </section>

        <section className="rounded-[10px] border border-err-400/25 bg-err-950/50 p-4">
          <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-err-300">
            <AlertTriangle size={14} /> Danger zone
          </div>
          <p className="mb-3 text-[12px] leading-4 text-ink-400">
            Delete this project, its {data.services.length} service{data.services.length === 1 ? '' : 's'} and every
            container and volume inside it. This cannot be undone.
          </p>
          <button
            onClick={removeProject}
            className="flex h-8 items-center gap-1.5 rounded-md border border-err-400/40 bg-err-950 px-3 text-[12px] font-medium text-err-300 transition-colors duration-150 hover:bg-err-400/20"
          >
            <Trash2 size={12} /> Delete project
          </button>
        </section>
      </div>
    </aside>
  );
}
