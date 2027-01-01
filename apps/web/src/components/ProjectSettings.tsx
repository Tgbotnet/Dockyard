import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  GitCompare,
  KeyRound,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import { Environment, Project } from '../types';
import { useSheetDrag } from '../hooks/useSheetDrag';
import { useToast } from './Toast';
import { ConfirmDialog, PromptDialog } from './ConfirmDialog';

interface EnvDiffResult {
  from: { id: string; name: string };
  to: { id: string; name: string };
  shared: { added: string[]; removed: string[]; changed: string[]; unchangedCount: number };
  services: Array<{
    serviceId: string;
    serviceName: string;
    added: string[];
    removed: string[];
    changed: string[];
    unchangedCount: number;
  }>;
}

export default function ProjectSettings({
  open,
  onClose,
  project,
  environments,
  currentEnvId,
  onSelectEnv,
  onChanged,
  onDeleted,
}: {
  open: boolean;
  onClose: () => void;
  project: Project;
  environments: Environment[];
  currentEnvId: string;
  onSelectEnv: (envId: string | undefined) => void;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<'general' | 'envs' | 'shared'>('general');
  const [name, setName] = useState(project.name);
  const [saving, setSaving] = useState(false);
  const [newEnv, setNewEnv] = useState('');
  const [creatingEnv, setCreatingEnv] = useState(false);
  const [cloneSource, setCloneSource] = useState<Environment | null>(null);
  const [confirmDeleteEnv, setConfirmDeleteEnv] = useState<Environment | null>(null);
  const [confirmDeleteProj, setConfirmDeleteProj] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Env diff state
  const [diffFrom, setDiffFrom] = useState('');
  const [diffTo, setDiffTo] = useState('');
  const [diffResult, setDiffResult] = useState<EnvDiffResult | null>(null);
  const [diffBusy, setDiffBusy] = useState(false);

  // Shared variables state
  const [sharedRaw, setSharedRaw] = useState('');
  const [sharedBaseline, setSharedBaseline] = useState('');
  const [sharedLoading, setSharedLoading] = useState(false);
  const [sharedSaving, setSharedSaving] = useState(false);
  const { grabberProps, sheetStyle } = useSheetDrag(onClose);

  useEffect(() => {
    setName(project.name);
  }, [project.name]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (environments.length >= 2 && !diffFrom) {
      setDiffFrom(environments[0].id);
      setDiffTo(environments[1].id);
    }
  }, [environments, diffFrom]);

  useEffect(() => {
    if (!open || tab !== 'shared' || !currentEnvId) return;
    setSharedLoading(true);
    api<{ raw: string }>(`/environments/${currentEnvId}/shared-variables`)
      .then((res) => {
        setSharedRaw(res.raw || '');
        setSharedBaseline(res.raw || '');
      })
      .catch((e) => toast.err(e.message))
      .finally(() => setSharedLoading(false));
  }, [open, tab, currentEnvId, toast]);

  if (!open) return null;

  async function renameProject() {
    const clean = name.trim();
    if (!clean || clean === project.name) return;
    setSaving(true);
    try {
      await api(`/projects/${project.id}`, { method: 'PATCH', body: { name: clean } });
      toast.ok('Project renamed');
      onChanged();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function addEnv() {
    const clean = newEnv.trim();
    if (!clean) return;
    setCreatingEnv(true);
    try {
      const env = await api<Environment>(`/projects/${project.id}/environments`, {
        method: 'POST',
        body: { name: clean },
      });
      setNewEnv('');
      toast.ok(`Environment “${env.name}” created`);
      onChanged();
      onSelectEnv(env.id);
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setCreatingEnv(false);
    }
  }

  async function cloneEnv(targetName: string) {
    if (!cloneSource) return;
    try {
      const env = await api<Environment>(
        `/projects/${project.id}/environments/${cloneSource.id}/clone`,
        { method: 'POST', body: { name: targetName } }
      );
      toast.ok(`Cloned “${cloneSource.name}” → “${env.name}”`);
      setCloneSource(null);
      onChanged();
      onSelectEnv(env.id);
    } catch (e: any) {
      toast.err(e.message);
    }
  }

  async function removeEnv() {
    if (!confirmDeleteEnv) return;
    setDeleting(true);
    try {
      await api(`/projects/${project.id}/environments/${confirmDeleteEnv.id}`, { method: 'DELETE' });
      toast.ok(`Deleted environment “${confirmDeleteEnv.name}”`);
      if (confirmDeleteEnv.id === currentEnvId) {
        onSelectEnv(undefined);
      }
      setConfirmDeleteEnv(null);
      onChanged();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setDeleting(false);
    }
  }

  async function runDiff() {
    if (!diffFrom || !diffTo || diffFrom === diffTo) return;
    setDiffBusy(true);
    try {
      const res = await api<EnvDiffResult>(
        `/projects/${project.id}/environments/diff?from=${diffFrom}&to=${diffTo}`
      );
      setDiffResult(res);
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setDiffBusy(false);
    }
  }

  async function saveShared() {
    setSharedSaving(true);
    try {
      const res = await api<{ count: number }>(`/environments/${currentEnvId}/shared-variables`, {
        method: 'PUT',
        body: { raw: sharedRaw },
      });
      setSharedBaseline(sharedRaw);
      toast.ok(`Saved ${res.count} shared variable${res.count === 1 ? '' : 's'}`);
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setSharedSaving(false);
    }
  }

  async function deleteProject() {
    setDeleting(true);
    try {
      await api(`/projects/${project.id}`, { method: 'DELETE' });
      toast.ok('Project deleted');
      onDeleted();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setDeleting(false);
      setConfirmDeleteProj(false);
    }
  }

  const currentEnvName = environments.find((e) => e.id === currentEnvId)?.name || 'environment';

  return (
    <>
      <div
        className="animate-backdrop-in fixed inset-0 z-40 bg-black/55 backdrop-blur-sm"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Project settings"
        style={sheetStyle}
        className="animate-sheet-up md:animate-slide-in-right ios-drawer fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] w-full flex-col rounded-t-[28px] border-t border-white/15 md:inset-x-auto md:right-0 md:top-0 md:h-full md:max-h-none md:w-[530px] md:rounded-none md:border-l md:border-t-0 md:border-white/[0.1]"
      >
        <div
          {...grabberProps}
          className="flex shrink-0 cursor-grab justify-center pt-2.5 pb-1 active:cursor-grabbing md:hidden"
        >
          <span className="ios-grabber" />
        </div>
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5 md:py-4">
          <div>
            <h2 className="font-display text-[19px] font-semibold tracking-[-0.02em] text-white">
              Project Settings
            </h2>
            <p className="text-[12px] text-ink-500">{project.name}</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-8 w-8 items-center justify-center rounded-full text-ink-400 transition hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-5 overflow-x-auto border-b border-white/[0.08] px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {[
            { id: 'general' as const, label: 'General' },
            { id: 'envs' as const, label: `Environments (${environments.length})` },
            { id: 'shared' as const, label: 'Shared Variables' },
          ].map((t) => (
            <button
              key={t.id}
              data-active={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`tab-underline relative shrink-0 py-3 text-[12.5px] font-medium transition ${
                tab === t.id ? 'text-white' : 'text-ink-400 hover:text-ink-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="ios-scroll flex-1 overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div key={tab} className="animate-fade-in">
            {tab === 'general' && (
              <div className="space-y-5">
                <div className="ios-panel rounded-[18px] p-4">
                  <label className="mb-1.5 block text-[12px] font-medium text-ink-300">
                    Project name
                  </label>
                  <div className="flex gap-2">
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void renameProject();
                      }}
                      className="ios-input h-10 flex-1 rounded-[11px] px-3 text-[13px] sm:h-9"
                    />
                    <button
                      onClick={() => void renameProject()}
                      disabled={saving || !name.trim() || name.trim() === project.name}
                      className="btn-primary h-10 rounded-[11px] px-4 text-[12.5px] font-semibold text-ink-950 disabled:opacity-40 sm:h-9"
                    >
                      {saving ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>

                <div className="rounded-[18px] border border-err-400/25 bg-err-950/35 p-4 backdrop-blur-xl">
                  <div className="font-display text-[14px] font-semibold text-err-300">Danger zone</div>
                  <p className="mt-1 text-[12px] leading-relaxed text-ink-400">
                    Deleting this project permanently removes all services, environments, deployments, variables, and attached Docker volumes.
                  </p>
                  <button
                    onClick={() => setConfirmDeleteProj(true)}
                    className="ios-control-danger mt-3.5 inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3.5 text-[12.5px] font-medium"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete project
                  </button>
                </div>
              </div>
            )}

            {tab === 'envs' && (
              <div className="space-y-5">
                <div className="ios-panel rounded-[18px] p-4">
                  <div className="mb-3 font-display text-[13.5px] font-semibold text-white">Environments</div>
                  <div className="space-y-2">
                    {environments.map((env) => {
                      const active = env.id === currentEnvId;
                      return (
                        <div
                          key={env.id}
                          className={`flex items-center justify-between gap-2 rounded-[12px] border px-3 py-2.5 transition ${
                            active
                              ? 'border-white/28 bg-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]'
                              : 'border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.05]'
                          }`}
                        >
                          <button
                            onClick={() => onSelectEnv(env.id)}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${
                                active ? 'bg-ok-400 text-ok-400 status-beacon' : 'bg-ink-600'
                              }`}
                            />
                            <span className="truncate text-[13px] font-medium text-white">
                              {env.name}
                            </span>
                            {env.is_default && (
                              <span className="rounded-md border border-white/[0.09] bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-ink-300">
                                default
                              </span>
                            )}
                          </button>
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => setCloneSource(env)}
                              title={`Clone ${env.name}`}
                              aria-label={`Clone environment ${env.name}`}
                              className="ios-control flex h-7 w-7 items-center justify-center rounded-[8px] text-ink-300"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            {!env.is_default && (
                              <button
                                onClick={() => setConfirmDeleteEnv(env)}
                                title={`Delete ${env.name}`}
                                aria-label={`Delete environment ${env.name}`}
                                className="ios-control flex h-7 w-7 items-center justify-center rounded-[8px] text-ink-300 hover:!border-err-400/40 hover:!text-err-300"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void addEnv();
                    }}
                    className="mt-3.5 flex gap-2"
                  >
                    <input
                      value={newEnv}
                      onChange={(e) => setNewEnv(e.target.value)}
                      placeholder="New env name (e.g. staging)"
                      className="ios-input h-10 flex-1 rounded-[11px] px-3 text-[12.5px] sm:h-9"
                    />
                    <button
                      type="submit"
                      disabled={creatingEnv || !newEnv.trim()}
                      className="ios-control inline-flex h-10 items-center gap-1 rounded-[11px] px-3.5 text-[12.5px] font-medium text-white disabled:opacity-40 sm:h-9"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add
                    </button>
                  </form>
                </div>

                {environments.length >= 2 && (
                  <div className="ios-panel rounded-[18px] p-4">
                    <div className="mb-2.5 flex items-center gap-2 font-display text-[13.5px] font-semibold text-white">
                      <GitCompare className="h-3.5 w-3.5 text-ink-300" /> Compare variable keys
                    </div>
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                      <select
                        value={diffFrom}
                        onChange={(e) => setDiffFrom(e.target.value)}
                        className="ios-input h-9 rounded-[10px] px-2.5 text-[12px]"
                      >
                        {environments.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.name}
                          </option>
                        ))}
                      </select>
                      <span className="font-mono text-[11px] text-ink-500">vs</span>
                      <select
                        value={diffTo}
                        onChange={(e) => setDiffTo(e.target.value)}
                        className="ios-input h-9 rounded-[10px] px-2.5 text-[12px]"
                      >
                        {environments.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      onClick={() => void runDiff()}
                      disabled={diffBusy || diffFrom === diffTo}
                      className="ios-control mt-2.5 h-9 w-full rounded-[10px] text-[12px] font-medium text-white disabled:opacity-40"
                    >
                      {diffBusy ? 'Comparing…' : 'Run diff'}
                    </button>
                    {diffResult && (
                      <div className="mt-3 space-y-2 border-t border-white/[0.08] pt-3 text-[11.5px]">
                        <DiffBlock label="Shared variables" d={diffResult.shared} />
                        {diffResult.services.map((s) => (
                          <DiffBlock key={s.serviceId} label={s.serviceName} d={s} />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {tab === 'shared' && (
              <div className="space-y-4">
                <div className="ios-panel rounded-[18px] p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 font-display text-[13.5px] font-semibold text-white">
                        <KeyRound className="h-3.5 w-3.5 text-ink-300" /> Shared variables ({currentEnvName})
                      </div>
                      <p className="mt-0.5 text-[11.5px] text-ink-400">
                        Reference in any service using{' '}
                        <code className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10.5px] text-ink-100">
                          {'${{shared.KEY}}'}
                        </code>
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <label
                        title="Import .env file"
                        className="ios-control flex h-8 w-8 cursor-pointer items-center justify-center rounded-[9px] text-ink-300"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <input
                          type="file"
                          accept=".env,text/plain"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            f.text().then((t) => setSharedRaw(t));
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        title="Download .env"
                        onClick={() => {
                          const blob = new Blob([sharedRaw], { type: 'text/plain' });
                          const a = document.createElement('a');
                          a.href = URL.createObjectURL(blob);
                          a.download = `${project.name}-${currentEnvName}-shared.env`;
                          a.click();
                        }}
                        className="ios-control flex h-8 w-8 items-center justify-center rounded-[9px] text-ink-300"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {sharedLoading ? (
                    <div className="skeleton mt-3 h-40 rounded-[12px]" />
                  ) : (
                    <textarea
                      value={sharedRaw}
                      onChange={(e) => setSharedRaw(e.target.value)}
                      rows={12}
                      placeholder={'API_BASE_URL=https://api.example.com\nLOG_LEVEL=info'}
                      className="ios-input mt-3 w-full rounded-[12px] p-3 font-mono text-[12px] leading-relaxed"
                    />
                  )}

                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-[11px] text-ink-500">
                      {sharedRaw !== sharedBaseline ? 'Unsaved changes' : 'All changes saved'}
                    </span>
                    <button
                      onClick={() => void saveShared()}
                      disabled={sharedSaving || sharedRaw === sharedBaseline}
                      className="btn-primary inline-flex h-9 items-center gap-1.5 rounded-[10px] px-4 text-[12px] font-semibold text-ink-950 disabled:opacity-40"
                    >
                      {sharedRaw === sharedBaseline ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      {sharedSaving ? 'Saving…' : 'Save shared'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>

      <PromptDialog
        open={cloneSource !== null}
        title={`Clone “${cloneSource?.name || ''}”`}
        description="Copies all shared variables, service variables, edges, and generates domains in the new environment."
        label="New environment name"
        placeholder="staging"
        defaultValue={cloneSource ? `${cloneSource.name}-copy` : ''}
        confirmLabel="Clone environment"
        onConfirm={(val) => void cloneEnv(val)}
        onCancel={() => setCloneSource(null)}
      />

      <ConfirmDialog
        open={confirmDeleteEnv !== null}
        title={`Delete environment “${confirmDeleteEnv?.name || ''}”?`}
        description="Stops and removes all containers, volumes, and network resources for this environment."
        confirmLabel="Delete environment"
        danger
        busy={deleting}
        onConfirm={() => void removeEnv()}
        onCancel={() => setConfirmDeleteEnv(null)}
      />

      <ConfirmDialog
        open={confirmDeleteProj}
        title={`Delete project “${project.name}”?`}
        description="This permanently deletes all services, deployments, variables, domains, and volumes."
        confirmLabel="Delete project"
        danger
        busy={deleting}
        onConfirm={() => void deleteProject()}
        onCancel={() => setConfirmDeleteProj(false)}
      />
    </>
  );
}

function DiffBlock({
  label,
  d,
}: {
  label: string;
  d: { added: string[]; removed: string[]; changed: string[]; unchangedCount: number };
}) {
  const hasDiff = d.added.length > 0 || d.removed.length > 0 || d.changed.length > 0;
  return (
    <div className="ios-tile rounded-[11px] p-3">
      <div className="flex items-center justify-between">
        <span className="font-medium text-white">{label}</span>
        {!hasDiff && <span className="font-mono text-[10.5px] text-ok-300">identical ({d.unchangedCount})</span>}
      </div>
      {hasDiff && (
        <div className="mt-1.5 space-y-0.5 font-mono text-[10.5px]">
          {d.added.map((k) => (
            <div key={`+${k}`} className="text-ok-300">
              + {k}
            </div>
          ))}
          {d.removed.map((k) => (
            <div key={`-${k}`} className="text-err-300">
              − {k}
            </div>
          ))}
          {d.changed.map((k) => (
            <div key={`~${k}`} className="text-warn-300">
              ~ {k} (value differs)
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
