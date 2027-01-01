import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Ban,
  Box,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  Globe,
  HardDrive,
  History,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  Square,
  Terminal,
  Trash2,
  Upload,
  Webhook,
  X,
  XCircle,
} from 'lucide-react';
import { parseEnvFile, serializeEnvFile } from '@railclone/shared';
import { api, formatBytes, statusStyle, timeAgo } from '../api';
import { Deployment, ServiceDetail } from '../types';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { useSheetDrag } from '../hooks/useSheetDrag';
import { useToast } from './Toast';
import { ConfirmDialog } from './ConfirmDialog';
import Sparkline from './Sparkline';
import TerminalTab from './TerminalTab';

export type InspectorTab = 'deployments' | 'variables' | 'metrics' | 'terminal' | 'settings';

function formatDuration(start?: string | null, end?: string | null): string | null {
  if (!start) return null;
  const t0 = new Date(start).getTime();
  const t1 = end ? new Date(end).getTime() : Date.now();
  const ms = Math.max(0, t1 - t0);
  if (ms < 1000) return `${ms}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

function stableStringify(obj: Record<string, any>): string {
  const keys = Object.keys(obj).sort();
  const out: Record<string, any> = {};
  for (const k of keys) out[k] = obj[k];
  return JSON.stringify(out);
}

async function copySafe(text: string, toast: ReturnType<typeof useToast>, label = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast.ok(label);
  } catch {
    toast.err('Clipboard unavailable in this browser context');
  }
}

export default function Inspector({
  serviceId,
  environmentId,
  tab,
  onTabChange,
  onClose,
  onOpenLogs,
  onMutated,
  onDeleted,
  onCloned,
}: {
  serviceId: string;
  environmentId: string;
  tab: InspectorTab;
  onTabChange: (t: InspectorTab) => void;
  onClose: () => void;
  onOpenLogs: (deploymentId: string | null, mode: 'build' | 'runtime') => void;
  onMutated: () => void;
  onDeleted: () => void;
  onCloned?: (newServiceId: string) => void;
}) {
  const toast = useToast();
  const [detail, setDetail] = useState<ServiceDetail | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const { grabberProps, sheetStyle } = useSheetDrag(onClose);

  useEffect(() => {
    const activeBtn = tabsRef.current?.querySelector<HTMLButtonElement>('[data-active="true"]');
    activeBtn?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [tab, serviceId]);

  const load = useCallback(async () => {
    try {
      const d = await api<ServiceDetail>(
        `/services/${serviceId}?environmentId=${encodeURIComponent(environmentId)}`
      );
      setDetail(d);
      setLoadErr('');
    } catch (e: any) {
      setLoadErr(e.message || 'Failed to load service');
    }
  }, [serviceId, environmentId]);

  useEffect(() => {
    setDetail(null);
    setLoadErr('');
    void load();
  }, [load]);

  useVisibilityPolling(load, 3000, true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const act = async (name: string, fn: () => Promise<any>, okMsg?: string) => {
    setBusy(name);
    try {
      await fn();
      if (okMsg) toast.ok(okMsg);
      await load();
      onMutated();
    } catch (e: any) {
      toast.err(e.message || 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const latestDep = detail?.deployments?.[0] || null;
  const inProgressDep = detail?.deployments?.find((d) =>
    ['queued', 'building', 'deploying'].includes(d.status)
  );
  const status = inProgressDep?.status || detail?.activeDeployment?.status || latestDep?.status || 'idle';
  const st = statusStyle(status);
  const hasAnyLogs = Boolean(latestDep || detail?.activeDeployment);

  const tabs: Array<{ id: InspectorTab; label: string; icon: any }> = [
    { id: 'deployments', label: 'Deployments', icon: History },
    { id: 'variables', label: 'Variables', icon: KeyRound },
    { id: 'metrics', label: 'Metrics', icon: Activity },
    { id: 'terminal', label: 'Shell', icon: Terminal },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <aside
      role="dialog"
      aria-label={detail ? `Service inspector: ${detail.name}` : 'Service inspector'}
      style={sheetStyle}
      className="animate-sheet-up md:animate-slide-in-right ios-drawer fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] w-full flex-col rounded-t-[28px] border-t border-white/15 md:inset-x-auto md:right-0 md:top-0 md:h-full md:max-h-none md:w-[600px] md:rounded-none md:border-l md:border-t-0 md:border-white/[0.1] lg:w-[648px]"
    >
      {/* iOS Bottom Sheet Grab Handle (phone only, drag to dismiss) */}
      <div
        {...grabberProps}
        className="flex shrink-0 cursor-grab justify-center pt-2.5 pb-1 active:cursor-grabbing md:hidden"
      >
        <span className="ios-grabber" />
      </div>
      {/* Header */}
      <div className="shrink-0 border-b border-white/[0.08] px-4 pt-2 sm:px-5 md:pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] border border-white/[0.14] bg-white/[0.06] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]">
              {detail?.check_type === 'tcp' ? (
                <Database className="h-5 w-5 text-info-300" />
              ) : detail?.source_type === 'repo' ? (
                <GitBranch className="h-5 w-5 text-white" />
              ) : (
                <Box className="h-5 w-5 text-ok-300" />
              )}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate font-display text-[19.5px] font-semibold leading-tight tracking-[-0.02em] text-white">
                  {detail?.name || 'Loading…'}
                </h2>
                {detail && (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium ${st.bg} ${st.text} ${st.border}`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${st.dot} ${
                        ['building', 'deploying', 'queued'].includes(status)
                          ? 'animate-breathe'
                          : status === 'active'
                            ? 'status-beacon text-ok-400'
                            : ''
                      }`}
                    />
                    {st.label}
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate font-mono text-[11px] text-ink-500">
                {detail ? (detail.source_type === 'repo' ? detail.repo_url : detail.image) : ''}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close inspector"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-400 transition hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Action bar */}
        {detail && (
          <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
            <button
              disabled={busy !== null}
              onClick={() =>
                void act(
                  'redeploy',
                  async () => {
                    const dep = await api<{ id: string }>(`/services/${serviceId}/deploy`, {
                      method: 'POST',
                      body: { environmentId },
                    });
                    onOpenLogs(dep.id, 'build');
                  },
                  'Deployment queued'
                )
              }
              className="btn-primary btn-sheen inline-flex h-8 items-center gap-1.5 rounded-[10px] px-3 text-[12px] font-semibold text-ink-950 disabled:opacity-45"
            >
              {busy === 'redeploy' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              Redeploy
            </button>

            {inProgressDep && (
              <button
                disabled={busy !== null}
                onClick={() =>
                  void act(
                    'cancel',
                    () => api(`/deployments/${inProgressDep.id}/cancel`, { method: 'POST' }),
                    'Deployment cancelled'
                  )
                }
                className="ios-control-danger inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[12px] font-medium disabled:opacity-50"
              >
                <Ban className="h-3.5 w-3.5" /> Cancel
              </button>
            )}

            <button
              disabled={busy !== null || !detail.activeDeployment}
              onClick={() =>
                void act(
                  'restart',
                  () => api(`/services/${serviceId}/restart`, { method: 'POST', body: { environmentId } }),
                  'Container restarted'
                )
              }
              className="ios-control inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[12px] font-medium text-ink-100 disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy === 'restart' ? 'animate-spin' : ''}`} />
              Restart
            </button>

            <button
              disabled={busy !== null || !detail.activeDeployment}
              onClick={() =>
                void act(
                  'stop',
                  () => api(`/services/${serviceId}/stop`, { method: 'POST', body: { environmentId } }),
                  'Service stopped'
                )
              }
              className="ios-control inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[12px] font-medium text-ink-100 disabled:opacity-40"
            >
              <Square className="h-3 w-3" /> Stop
            </button>

            {hasAnyLogs && (
              <button
                onClick={() =>
                  onOpenLogs(
                    latestDep?.id || detail.activeDeployment?.id || null,
                    detail.activeDeployment ? 'runtime' : 'build'
                  )
                }
                className="ios-control inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[12px] font-medium text-ink-100"
              >
                <Terminal className="h-3.5 w-3.5 text-info-300" /> Logs
              </button>
            )}
          </div>
        )}

        {/* Tabs */}
        <div
          ref={tabsRef}
          className="mt-3 flex gap-4 overflow-x-auto [scrollbar-width:none] sm:gap-5 [&::-webkit-scrollbar]:hidden"
        >
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                data-active={active}
                onClick={() => onTabChange(t.id)}
                className={`tab-underline relative flex shrink-0 items-center gap-1.5 pb-2.5 pt-1 text-[12.5px] font-medium transition ${
                  active ? 'text-white' : 'text-ink-400 hover:text-ink-200'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-white' : 'text-ink-500'}`} />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Body */}
      <div className="ios-scroll flex-1 overflow-y-auto p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-5">
        {loadErr && !detail ? (
          <div className="rounded-[14px] border border-err-400/30 bg-err-950/75 p-4 text-[13px] text-err-300">
            <div>{loadErr}</div>
            <button
              onClick={() => void load()}
              className="ios-control-danger mt-3 rounded-[9px] px-3 py-1.5 text-[12px] font-medium"
            >
              Retry
            </button>
          </div>
        ) : !detail ? (
          <div className="space-y-3">
            <div className="skeleton h-20 rounded-[14px] border border-white/[0.07]" />
            <div className="skeleton h-40 rounded-[14px] border border-white/[0.07]" />
          </div>
        ) : (
          <div key={tab} className="animate-fade-in">
            {tab === 'deployments' && (
              <DeploymentsTab
                detail={detail}
                environmentId={environmentId}
                onOpenLogs={onOpenLogs}
                onReload={async () => {
                  await load();
                  onMutated();
                }}
              />
            )}
            {tab === 'variables' && (
              <VariablesTab serviceId={serviceId} environmentId={environmentId} />
            )}
            {tab === 'metrics' && (
              <MetricsTab
                serviceId={serviceId}
                environmentId={environmentId}
                configuredCpu={detail.cpu_limit ? Number(detail.cpu_limit) : null}
                configuredMemMb={detail.memory_limit || null}
              />
            )}
            {tab === 'terminal' && (
              <TerminalTab
                serviceId={serviceId}
                environmentId={environmentId}
                running={Boolean(detail.activeDeployment)}
              />
            )}
            {tab === 'settings' && (
              <SettingsTab
                detail={detail}
                environmentId={environmentId}
                onSaved={async () => {
                  await load();
                  onMutated();
                }}
                onDeleted={onDeleted}
                onCloned={onCloned}
              />
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

/* ==================== DEPLOYMENTS TAB ==================== */
function DeploymentsTab({
  detail,
  environmentId,
  onOpenLogs,
  onReload,
}: {
  detail: ServiceDetail;
  environmentId: string;
  onOpenLogs: (deploymentId: string | null, mode: 'build' | 'runtime') => void;
  onReload: () => Promise<void>;
}) {
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(detail.deployments[0]?.id || null);
  const [search, setSearch] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Deployment | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!selectedId && detail.deployments[0]) setSelectedId(detail.deployments[0].id);
    if (selectedId && !detail.deployments.some((d) => d.id === selectedId)) {
      setSelectedId(detail.deployments[0]?.id || null);
    }
  }, [detail.deployments, selectedId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return detail.deployments.filter(
      (d) =>
        !q ||
        `${d.id} ${d.status} ${d.commit_message || ''} ${d.image_tag || ''}`.toLowerCase().includes(q)
    );
  }, [detail.deployments, search]);

  const selected = detail.deployments.find((d) => d.id === selectedId) || filtered[0] || null;

  const rollback = async (dep: Deployment) => {
    setBusy(true);
    try {
      const next = await api<{ id: string }>(`/services/${detail.id}/rollback`, {
        method: 'POST',
        body: { deploymentId: dep.id },
      });
      toast.ok(`Rolling back to ${dep.id.slice(0, 8)}…`);
      onOpenLogs(next.id, 'build');
      await onReload();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (dep: Deployment) => {
    setBusy(true);
    try {
      await api(`/deployments/${dep.id}/cancel`, { method: 'POST' });
      toast.ok('Deployment cancelled');
      await onReload();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api(`/deployments/${deleteTarget.id}`, { method: 'DELETE' });
      toast.ok('Deployment deleted');
      setDeleteTarget(null);
      await onReload();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (detail.deployments.length === 0) {
    return (
      <div className="rounded-[12px] border border-dashed border-white/[0.1] bg-white/[0.025] p-8 text-center">
        <History className="mx-auto h-7 w-7 text-ink-500" />
        <p className="mt-2.5 text-[13.5px] font-medium text-ink-200">No deployments yet</p>
        <p className="mt-1 text-[12px] text-ink-500">Click Redeploy above to trigger your first build.</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[210px_1fr]">
      {/* Left rail */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-ink-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter history…"
            className="h-8 w-full rounded-[8px] border border-white/[0.1] bg-black/40 pl-7 pr-2 text-[11.5px] text-ink-100 placeholder-ink-500 focus:border-white/50"
          />
        </div>
        <div className="max-h-[420px] space-y-1 overflow-y-auto pr-0.5">
          {filtered.map((d) => {
            const st = statusStyle(d.status);
            const active = selected?.id === d.id;
            const dur = formatDuration(d.started_at, d.finished_at);
            return (
              <button
                key={d.id}
                onClick={() => setSelectedId(d.id)}
                className={`relative w-full rounded-[9px] border px-3 py-2 text-left transition ${
                  active
                    ? 'border-white/28 bg-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]'
                    : 'border-white/[0.075] bg-ink-850 hover:bg-white/[0.07]'
                }`}
              >
                {active && (
                  <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-white" />
                )}
                <div className="flex items-center justify-between gap-1.5">
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${st.dot} ${
                        ['building', 'deploying', 'queued'].includes(d.status) ? 'animate-breathe' : ''
                      }`}
                    />
                    <span className="font-mono text-[11.5px] font-medium text-ink-100">
                      {d.id.slice(0, 8)}
                    </span>
                  </span>
                  <span className="text-[10px] text-ink-500 tabular-nums">{dur || timeAgo(d.created_at)}</span>
                </div>
                <div className={`mt-0.5 truncate text-[11px] ${st.text}`}>
                  {st.label} · {timeAgo(d.created_at)}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right detail pane */}
      {selected && (
        <div className="rounded-[12px] border border-white/[0.095] bg-white/[0.038] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusStyle(selected.status).bg} ${statusStyle(selected.status).text} ${statusStyle(selected.status).border}`}
              >
                {statusStyle(selected.status).label}
              </span>
              <span className="font-mono text-[11.5px] text-ink-400">{selected.id.slice(0, 12)}</span>
            </div>
            <span className="text-[11px] text-ink-500 tabular-nums">
              {formatDuration(selected.started_at, selected.finished_at) || '—'}
            </span>
          </div>

          {selected.error && (
            <div className="mt-3 rounded-[9px] border border-err-400/30 bg-err-950 p-2.5 font-mono text-[11px] leading-relaxed text-err-300 break-words">
              {selected.error}
            </div>
          )}

          <dl className="mt-3.5 space-y-2 text-[12px]">
            {[
              ['Image', selected.image_tag || '—'],
              ['Commit', selected.commit_sha ? `${selected.commit_sha.slice(0, 7)} ${selected.commit_message || ''}` : '—'],
              ['Container', selected.container_name || '—'],
              ['Created', timeAgo(selected.created_at)],
              ['Started', selected.started_at ? new Date(selected.started_at).toLocaleString() : '—'],
              ['Finished', selected.finished_at ? new Date(selected.finished_at).toLocaleString() : '—'],
            ].map(([k, v]) => (
              <div key={k} className="grid grid-cols-[80px_1fr] gap-2 border-t border-white/[0.1]/50 pt-2">
                <dt className="text-ink-500">{k}</dt>
                <dd className="break-all font-mono text-[11.5px] text-ink-200">{v}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-4 flex flex-wrap gap-2 border-t border-white/[0.1] pt-3.5">
            <button
              onClick={() => onOpenLogs(selected.id, 'build')}
              className="btn-primary inline-flex h-8 items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-semibold text-ink-950"
            >
              <Terminal className="h-3.5 w-3.5" /> Build logs
            </button>
            {selected.status === 'active' && (
              <button
                onClick={() => onOpenLogs(selected.id, 'runtime')}
                className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-white/[0.11] bg-white/[0.06] px-3 text-[12px] text-ink-200 hover:bg-white/[0.1]"
              >
                <Activity className="h-3.5 w-3.5 text-ok-400" /> Runtime logs
              </button>
            )}
            {['queued', 'building', 'deploying'].includes(selected.status) && (
              <button
                disabled={busy}
                onClick={() => void cancel(selected)}
                className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-err-400/35 bg-err-950 px-3 text-[12px] text-err-300 hover:bg-err-400/15 disabled:opacity-40"
              >
                <Ban className="h-3.5 w-3.5" /> Cancel
              </button>
            )}
            {selected.status !== 'active' && selected.image_tag && (
              <button
                disabled={busy}
                onClick={() => void rollback(selected)}
                className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-white/25 bg-white/[0.08] px-3 text-[12px] text-white hover:bg-white/[0.14] disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Rollback here
              </button>
            )}
            {selected.status !== 'active' && (
              <button
                disabled={busy}
                onClick={() => setDeleteTarget(selected)}
                className="ml-auto inline-flex h-8 items-center gap-1 rounded-[8px] border border-white/[0.11] bg-white/[0.06] px-2.5 text-[12px] text-ink-400 hover:border-err-400/40 hover:text-err-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="hidden">{environmentId}</div>
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`Delete deployment ${deleteTarget?.id.slice(0, 8)}?`}
        description="Removes this deployment record and its container if still present."
        confirmLabel="Delete"
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

/* ==================== VARIABLES TAB ==================== */
interface VarRow {
  uid: number;
  key: string;
  value: string;
}

function VariablesTab({ serviceId, environmentId }: { serviceId: string; environmentId: string }) {
  const toast = useToast();
  const nextUid = useRef(1);
  const makeRows = (map: Record<string, string>): VarRow[] =>
    Object.entries(map).map(([key, value]) => ({ uid: nextUid.current++, key, value }));
  const mapFromRows = (list: VarRow[]): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const r of list) {
      const k = r.key.trim();
      if (k) out[k] = r.value;
    }
    return out;
  };

  const [mode, setMode] = useState<'kv' | 'raw' | 'resolved'>('kv');
  const [rows, setRows] = useState<VarRow[]>([]);
  const [sharedRows, setSharedRows] = useState<VarRow[]>([]);
  const [raw, setRaw] = useState('');
  const [resolved, setResolved] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [baseline, setBaseline] = useState('{}');
  const [sharedBaseline, setSharedBaseline] = useState('{}');
  const [reveal, setReveal] = useState<Record<number, boolean>>({});
  const [revealShared, setRevealShared] = useState<Record<number, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<any>(
        `/services/${serviceId}/variables?environmentId=${encodeURIComponent(environmentId)}`
      );
      const vRows = makeRows(res.variables || {});
      const sRows = makeRows(res.shared || {});
      setRows(vRows);
      setSharedRows(sRows);
      setRaw(serializeEnvFile(res.variables || {}));
      setResolved(res.resolved || {});
      setErrors(res.errors || {});
      setSuggestions(res.suggestions || []);
      setBaseline(stableStringify(res.variables || {}));
      setSharedBaseline(stableStringify(res.shared || {}));
    } catch (e: any) {
      toast.err(e.message || 'Failed to load variables');
    } finally {
      setLoading(false);
    }
  }, [serviceId, environmentId, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const switchMode = (next: 'kv' | 'raw' | 'resolved') => {
    if (mode === 'raw' && next === 'kv') {
      setRows(makeRows(parseEnvFile(raw)));
    } else if (mode === 'kv' && next === 'raw') {
      setRaw(serializeEnvFile(mapFromRows(rows)));
    }
    setMode(next);
  };

  const currentMap = mode === 'raw' ? parseEnvFile(raw) : mapFromRows(rows);
  const dirty = stableStringify(currentMap) !== baseline;
  const sharedDirty = stableStringify(mapFromRows(sharedRows)) !== sharedBaseline;

  const saveServiceVars = async () => {
    setSaving(true);
    try {
      const payload = mode === 'raw' ? { environmentId, raw } : { environmentId, variables: mapFromRows(rows) };
      await api(`/services/${serviceId}/variables`, { method: 'PUT', body: payload });
      toast.ok('Variables saved — redeploy to apply');
      await load();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setSaving(false);
    }
  };

  const saveSharedVars = async () => {
    setSaving(true);
    try {
      await api(`/environments/${environmentId}/shared-variables`, {
        method: 'PUT',
        body: { variables: mapFromRows(sharedRows) },
      });
      toast.ok('Shared variables saved');
      await load();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="skeleton h-60 rounded-[12px]" />;

  return (
    <div className="space-y-5">
      {/* Mode switcher + Import/Export */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex rounded-[9px] border border-white/[0.1] bg-black/50 p-0.5 text-[11.5px]">
          {(
            [
              ['kv', 'Key / Value'],
              ['raw', 'Raw .env'],
              ['resolved', 'Resolved'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => switchMode(id)}
              className={`rounded-[7px] px-2.5 py-1 font-medium transition ${
                mode === id ? 'bg-ink-100 text-ink-950 font-semibold' : 'text-ink-400 hover:text-ink-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <label
            title="Import .env file"
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[8px] border border-white/[0.095] bg-white/[0.038] px-2.5 text-[11.5px] text-ink-300 hover:bg-white/[0.07]"
          >
            <Upload className="h-3 w-3" /> Import
            <input
              type="file"
              accept=".env,text/plain"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                f.text().then((text) => {
                  const parsed = parseEnvFile(text);
                  setRaw(serializeEnvFile(parsed));
                  setRows(makeRows(parsed));
                  toast.info(`Loaded ${Object.keys(parsed).length} variables — click Save`);
                });
                e.target.value = '';
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              const text = serializeEnvFile(currentMap);
              const blob = new Blob([text], { type: 'text/plain' });
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = `service-${serviceId.slice(0, 6)}.env`;
              a.click();
            }}
            className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-white/[0.095] bg-white/[0.038] px-2.5 text-[11.5px] text-ink-300 hover:bg-white/[0.07]"
          >
            <Download className="h-3 w-3" /> Export
          </button>
        </div>
      </div>

      {/* Reference chips */}
      {suggestions.length > 0 && mode !== 'resolved' && (
        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
          <span className="text-ink-500">Insert ref:</span>
          {suggestions.slice(0, 8).map((ref) => (
            <button
              key={ref}
              type="button"
              onClick={() => void copySafe(`\${{${ref}}}`, toast, `Copied \${{${ref}}}`)}
              className="rounded-[5px] border border-white/[0.095] bg-white/[0.038] px-1.5 py-0.5 font-mono text-white hover:border-white/30"
            >
              {`\${{${ref}}}`}
            </button>
          ))}
        </div>
      )}

      {mode === 'kv' && (
        <div className="space-y-2">
          {rows.map((r) => {
            const shown = Boolean(reveal[r.uid]);
            const rowErr = r.key && errors[r.key];
            return (
              <div key={r.uid} className="space-y-1">
                <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
                  <input
                    value={r.key}
                    onChange={(e) =>
                      setRows((prev) => prev.map((x) => (x.uid === r.uid ? { ...x, key: e.target.value } : x)))
                    }
                    placeholder="KEY_NAME"
                    className="h-9 rounded-[8px] border border-white/[0.095] bg-white/[0.038] px-2.5 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-white/50"
                  />
                  <div className="relative">
                    <input
                      type={shown ? 'text' : 'password'}
                      value={r.value}
                      onChange={(e) =>
                        setRows((prev) => prev.map((x) => (x.uid === r.uid ? { ...x, value: e.target.value } : x)))
                      }
                      placeholder="value"
                      className="h-9 w-full rounded-[8px] border border-white/[0.095] bg-white/[0.038] pl-2.5 pr-14 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-white/50"
                    />
                    <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 gap-0.5">
                      <button
                        type="button"
                        onClick={() => setReveal((p) => ({ ...p, [r.uid]: !shown }))}
                        aria-label={shown ? 'Hide value' : 'Reveal value'}
                        className="rounded p-1 text-ink-500 hover:text-ink-200"
                      >
                        {shown ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => void copySafe(r.value, toast, `Copied ${r.key}`)}
                        aria-label="Copy value"
                        className="rounded p-1 text-ink-500 hover:text-ink-200"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRows((prev) => prev.filter((x) => x.uid !== r.uid));
                      setReveal((p) => {
                        const copy = { ...p };
                        delete copy[r.uid];
                        return copy;
                      });
                    }}
                    aria-label="Remove variable"
                    className="flex h-9 w-9 items-center justify-center rounded-[8px] border border-white/[0.095] bg-white/[0.038] text-ink-500 hover:border-err-400/40 hover:text-err-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {rowErr && <p className="text-[11px] text-warn-300">{rowErr}</p>}
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => setRows((prev) => [...prev, { uid: nextUid.current++, key: '', value: '' }])}
            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-dashed border-white/[0.1] px-3 text-[12px] text-ink-300 hover:border-white/30 hover:text-ink-100"
          >
            <Plus className="h-3.5 w-3.5" /> Add variable
          </button>
        </div>
      )}

      {mode === 'raw' && (
        <textarea
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          rows={12}
          placeholder={'FOO=bar\nDATABASE_URL=${{postgres.DATABASE_URL}}'}
          className="w-full rounded-[10px] border border-white/[0.1] bg-black/50 p-3 font-mono text-[12px] leading-relaxed text-ink-100 placeholder-ink-500 focus:border-white/50"
        />
      )}

      {mode === 'resolved' && (
        <div className="space-y-1.5 rounded-[12px] border border-white/[0.095] bg-white/[0.038] p-3">
          {Object.entries(resolved).length === 0 ? (
            <p className="py-4 text-center text-[12px] text-ink-500">No resolved variables.</p>
          ) : (
            Object.entries(resolved)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, v]) => (
                <div
                  key={k}
                  className="grid grid-cols-[1fr_1.4fr_auto] items-center gap-2 border-b border-white/[0.1]/50 py-1.5 font-mono text-[11.5px] last:border-0"
                >
                  <span className="truncate text-white">{k}</span>
                  <span className="truncate text-ink-200">{v}</span>
                  <button
                    onClick={() => void copySafe(v, toast, `Copied ${k}`)}
                    className="rounded p-1 text-ink-500 hover:text-ink-200"
                  >
                    <Copy className="h-3 w-3" />
                  </button>
                </div>
              ))
          )}
        </div>
      )}

      {mode !== 'resolved' && (
        <div className="sticky bottom-0 flex items-center justify-between rounded-[11px] border border-white/[0.1] bg-black/40/95 px-3.5 py-2.5 backdrop-blur">
          <span className={`text-[11.5px] ${dirty ? 'text-warn-300' : 'text-ink-500'}`}>
            {dirty ? 'Unsaved service variables' : 'Up to date'}
          </span>
          <button
            disabled={saving || !dirty}
            onClick={() => void saveServiceVars()}
            className="btn-primary inline-flex h-8 items-center gap-1.5 rounded-[9px] px-3.5 text-[12px] font-semibold text-ink-950 disabled:opacity-40"
          >
            {dirty ? <Save className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
            Save variables
          </button>
        </div>
      )}

      {/* Shared variables section */}
      <div className="border-t border-white/[0.1] pt-5">
        <div className="mb-2.5 flex items-center justify-between">
          <div>
            <h3 className="text-[13px] font-semibold text-ink-100">Shared environment variables</h3>
            <p className="text-[11px] text-ink-500">Available to every service via {'${{shared.KEY}}'}</p>
          </div>
          <button
            disabled={saving || !sharedDirty}
            onClick={() => void saveSharedVars()}
            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-white/[0.11] bg-white/[0.06] px-3 text-[11.5px] font-medium text-ink-100 hover:bg-white/[0.1] disabled:opacity-40"
          >
            <Save className="h-3 w-3" /> Save shared
          </button>
        </div>
        <div className="space-y-2">
          {sharedRows.map((r) => {
            const shown = Boolean(revealShared[r.uid]);
            return (
              <div key={r.uid} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                <input
                  value={r.key}
                  onChange={(e) =>
                    setSharedRows((prev) => prev.map((x) => (x.uid === r.uid ? { ...x, key: e.target.value } : x)))
                  }
                  placeholder="SHARED_KEY"
                  className="h-8 rounded-[8px] border border-white/[0.095] bg-white/[0.038] px-2.5 font-mono text-[11.5px] text-ink-100 focus:border-white/50"
                />
                <div className="relative">
                  <input
                    type={shown ? 'text' : 'password'}
                    value={r.value}
                    onChange={(e) =>
                      setSharedRows((prev) => prev.map((x) => (x.uid === r.uid ? { ...x, value: e.target.value } : x)))
                    }
                    placeholder="value"
                    className="h-8 w-full rounded-[8px] border border-white/[0.095] bg-white/[0.038] pl-2.5 pr-8 font-mono text-[11.5px] text-ink-100 focus:border-white/50"
                  />
                  <button
                    type="button"
                    onClick={() => setRevealShared((p) => ({ ...p, [r.uid]: !shown }))}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-ink-500 hover:text-ink-200"
                  >
                    {shown ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setSharedRows((prev) => prev.filter((x) => x.uid !== r.uid))}
                  className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-white/[0.095] bg-white/[0.038] text-ink-500 hover:text-err-300"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => setSharedRows((prev) => [...prev, { uid: nextUid.current++, key: '', value: '' }])}
            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-dashed border-white/[0.1] px-3 text-[11.5px] text-ink-400 hover:border-white/30 hover:text-ink-100"
          >
            <Plus className="h-3 w-3" /> Add shared variable
          </button>
        </div>
      </div>
    </div>
  );
}

/* ==================== METRICS TAB ==================== */
interface MetricSample {
  ts: number;
  cpu: number;
  memUsed: number;
  memLimit: number;
  netRx: number;
  netTx: number;
}

function MetricsTab({
  serviceId,
  environmentId,
  configuredCpu,
  configuredMemMb,
}: {
  serviceId: string;
  environmentId: string;
  configuredCpu: number | null;
  configuredMemMb: number | null;
}) {
  const [range, setRange] = useState<'live' | '15m' | '1h' | '6h' | '24h'>('live');
  const [samples, setSamples] = useState<MetricSample[]>([]);
  const [running, setRunning] = useState(true);
  const [restarts, setRestarts] = useState(0);
  const [err, setErr] = useState('');

  const pollLive = useCallback(async () => {
    try {
      const m = await api<any>(
        `/services/${serviceId}/metrics?environmentId=${encodeURIComponent(environmentId)}`
      );
      setRunning(Boolean(m.running));
      setRestarts(Number(m.restarts || 0));
      setErr('');
      setSamples((prev) => [
        ...prev.slice(-59),
        {
          ts: m.ts || Date.now(),
          cpu: Number(m.cpu || 0),
          memUsed: Number(m.memUsed || 0),
          memLimit: Number(m.memLimit || 0),
          netRx: Number(m.netRx || 0),
          netTx: Number(m.netTx || 0),
        },
      ]);
    } catch (e: any) {
      setErr(e.message || 'Failed to read metrics');
    }
  }, [serviceId, environmentId]);

  const loadHistory = useCallback(async () => {
    try {
      const list = await api<MetricSample[]>(
        `/services/${serviceId}/metrics/history?environmentId=${encodeURIComponent(environmentId)}&range=${range}`
      );
      setSamples(list);
      setErr('');
    } catch (e: any) {
      setErr(e.message || 'Failed to load metric history');
    }
  }, [serviceId, environmentId, range]);

  useEffect(() => {
    setSamples([]);
    if (range === 'live') void pollLive();
    else void loadHistory();
  }, [range, pollLive, loadHistory]);

  useVisibilityPolling(pollLive, 2500, range === 'live');
  useVisibilityPolling(loadHistory, 30000, range !== 'live');

  const last = samples[samples.length - 1];
  const memCap = configuredMemMb ? configuredMemMb * 1024 * 1024 : last?.memLimit || 0;
  const memPct = memCap > 0 && last ? (last.memUsed / memCap) * 100 : null;
  const cpuPct = configuredCpu && last ? (last.cpu / (configuredCpu * 100)) * 100 : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex rounded-[8px] border border-white/[0.1] bg-black/50 p-0.5 text-[11px]">
          {(['live', '15m', '1h', '6h', '24h'] as const).map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={`rounded-[6px] px-2.5 py-1 font-medium uppercase transition ${
                range === r ? 'bg-ink-100 text-ink-950 font-semibold' : 'text-ink-400 hover:text-ink-100'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
        <div className="text-[11px] text-ink-500">
          {running ? `${samples.length} samples · ${restarts} restarts` : 'Container stopped'}
        </div>
      </div>

      {err && (
        <div className="rounded-[10px] border border-err-400/30 bg-err-950 px-3 py-2 text-[12px] text-err-300">
          {err}
        </div>
      )}

      {samples.length === 0 && !err ? (
        <div className="rounded-[12px] border border-dashed border-white/[0.1] py-10 text-center text-[12.5px] text-ink-500">
          {range === 'live'
            ? 'Collecting live container stats…'
            : 'No historical samples stored for this range yet (collector runs every 30s).'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          <Sparkline
            label="CPU Usage"
            color="#f2f3ef"
            values={samples.map((s) => s.cpu)}
            valueText={`${(last?.cpu || 0).toFixed(2)}%`}
            subText={configuredCpu ? `limit ${configuredCpu} vCPU` : 'no limit'}
            formatPoint={(v) => `${v.toFixed(2)}%`}
            limitPercent={cpuPct}
          />
          <Sparkline
            label="Memory Working Set"
            color="#cdd0c8"
            values={samples.map((s) => s.memUsed)}
            valueText={formatBytes(last?.memUsed)}
            subText={memCap > 0 ? `of ${formatBytes(memCap)}` : ''}
            formatPoint={(v) => formatBytes(v)}
            limitPercent={memPct}
          />
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
            <Sparkline
              label="Network RX"
              color="#a1a39a"
              height={68}
              values={samples.map((s) => s.netRx)}
              valueText={formatBytes(last?.netRx)}
              formatPoint={(v) => formatBytes(v)}
            />
            <Sparkline
              label="Network TX"
              color="#858780"
              height={68}
              values={samples.map((s) => s.netTx)}
              valueText={formatBytes(last?.netTx)}
              formatPoint={(v) => formatBytes(v)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/* ==================== SETTINGS TAB ==================== */
function SettingsTab({
  detail,
  environmentId,
  onSaved,
  onDeleted,
  onCloned,
}: {
  detail: ServiceDetail;
  environmentId: string;
  onSaved: () => Promise<void>;
  onDeleted: () => void;
  onCloned?: (newId: string) => void;
}) {
  const toast = useToast();
  const makeForm = (d: ServiceDetail) => ({
    name: d.name,
    repoUrl: d.repo_url || '',
    branch: d.branch || 'main',
    dockerfilePath: d.dockerfile_path || '',
    image: d.image || '',
    buildCommand: d.build_command || '',
    startCommand: d.start_command || '',
    port: d.port ? String(d.port) : '',
    healthcheckPath: d.healthcheck_path || '/',
    checkType: d.check_type || 'http',
    restartPolicy: d.restart_policy || 'unless-stopped',
    cpuLimit: d.cpu_limit ? String(d.cpu_limit) : '',
    memoryLimit: d.memory_limit ? String(d.memory_limit) : '',
    publicNetworking: Boolean(d.public_networking),
    autoDeploy: Boolean(d.auto_deploy),
    gitUsername: d.git_username || '',
    registryServer: d.registry_server || '',
    registryUsername: d.registry_username || '',
  });

  const [form, setForm] = useState(() => makeForm(detail));
  const [portDraft, setPortDraft] = useState(() => (detail.port ? String(detail.port) : ''));
  const [baseline, setBaseline] = useState(() => stableStringify(makeForm(detail)));
  const [saving, setSaving] = useState(false);

  // Domains & Cloudflare auto-sync
  const [newDomain, setNewDomain] = useState('');
  const [domainBusy, setDomainBusy] = useState<string | null>(null);
  const [verifyState, setVerifyState] = useState<Record<string, { status: string; label: string }>>({});
  const [openDnsId, setOpenDnsId] = useState<string | null>(null);
  const [cfStatus, setCfStatus] = useState<{
    configured: boolean;
    hasApiToken: boolean;
    tunnelId: string | null;
    cnameTarget: string | null;
    originUrl: string;
    missing: string[];
  } | null>(null);

  // Volumes
  const [volName, setVolName] = useState('data');
  const [volPath, setVolPath] = useState('/data');
  const [volBusy, setVolBusy] = useState(false);
  const [deleteVolId, setDeleteVolId] = useState<string | null>(null);

  // Webhook
  const [webhookSecret, setWebhookSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [generatedSecret, setGeneratedSecret] = useState('');
  const [deliveries, setDeliveries] = useState<any[]>([]);

  // Git & Docker Registry credentials
  const [gitToken, setGitToken] = useState('');
  const [clearGitToken, setClearGitToken] = useState(false);
  const [registryPassword, setRegistryPassword] = useState('');
  const [clearRegistryPassword, setClearRegistryPassword] = useState(false);
  const [showCreds, setShowCreds] = useState(false);

  // Delete / clone service
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const f = makeForm(detail);
    setForm(f);
    setPortDraft(f.port);
    setBaseline(stableStringify(f));
  }, [detail.id, detail.name, detail.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    api<any>('/cloudflare/status').then(setCfStatus).catch(() => {});
    if (detail.source_type !== 'repo') return;
    api<any[]>(`/services/${detail.id}/webhook/deliveries`)
      .then(setDeliveries)
      .catch(() => {});
  }, [detail.id, detail.source_type]);

  const dirty =
    stableStringify(form) !== baseline ||
    Boolean(webhookSecret) ||
    clearSecret ||
    Boolean(gitToken) ||
    clearGitToken ||
    Boolean(registryPassword) ||
    clearRegistryPassword;

  const save = async () => {
    setSaving(true);
    try {
      const body: Record<string, any> = {
        ...form,
        port: form.port ? Number(form.port) : null,
        cpuLimit: form.cpuLimit ? Number(form.cpuLimit) : null,
        memoryLimit: form.memoryLimit ? Number(form.memoryLimit) : null,
      };
      if (clearSecret) body.webhookSecret = '';
      else if (webhookSecret) body.webhookSecret = webhookSecret;
      if (clearGitToken) body.gitToken = '';
      else if (gitToken) body.gitToken = gitToken;
      if (clearRegistryPassword) body.registryPassword = '';
      else if (registryPassword) body.registryPassword = registryPassword;

      await api(`/services/${detail.id}`, { method: 'PATCH', body });
      setWebhookSecret('');
      setClearSecret(false);
      setGitToken('');
      setClearGitToken(false);
      setRegistryPassword('');
      setClearRegistryPassword(false);
      toast.ok('Settings saved — redeploy to apply runtime changes');
      await onSaved();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setSaving(false);
    }
  };

  const addDomain = async () => {
    const host = newDomain.trim().toLowerCase();
    if (!host) return;
    setDomainBusy('add');
    try {
      const res = await api<any>(`/services/${detail.id}/domains`, {
        method: 'POST',
        body: { environmentId, host },
      });
      setNewDomain('');
      if (res?.cloudflareSync?.ok) {
        toast.ok(`Added ${host} & synced Cloudflare Tunnel + DNS CNAME`);
      } else if (res?.autoRedeployed) {
        toast.info(`CF sync hit Unsupported Media Type — auto-redeploying service…`);
      } else if (res?.cloudflareSync && !res.cloudflareSync.ok) {
        toast.err(`Added ${host}, but Cloudflare sync failed: ${res.cloudflareSync.error}`);
      } else {
        toast.ok(`Added domain ${host} — redeploy to activate Traefik route`);
      }
      await onSaved();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setDomainBusy(null);
    }
  };

  const syncDomainCf = async (domainId: string, host: string) => {
    setDomainBusy(`cf:${domainId}`);
    try {
      await api(`/domains/${domainId}/sync-cloudflare`, { method: 'POST', body: {} });
      toast.ok(`Synced ${host} to Cloudflare Tunnel + DNS`);
      await onSaved();
    } catch (e: any) {
      const msg = String(e?.message || 'Cloudflare sync failed');
      if (/unsupported media type|\b415\b/i.test(msg)) {
        try {
          await api(`/services/${detail.id}/deploy`, {
            method: 'POST',
            body: { environmentId },
          });
          toast.info(`CF sync hit Unsupported Media Type — auto-redeploying ${detail.name}…`);
          await onSaved();
          return;
        } catch (depErr: any) {
          toast.err(depErr?.message || msg);
          return;
        }
      }
      toast.err(msg);
    } finally {
      setDomainBusy(null);
    }
  };

  const verifyDomain = async (domainId: string) => {
    setDomainBusy(domainId);
    try {
      const res = await api<any>(`/domains/${domainId}/verify`, { method: 'POST', body: {} });
      setVerifyState((p) => ({
        ...p,
        [domainId]: {
          status: res.status,
          label:
            res.status === 'verified'
              ? `Live (${res.http?.protocol} ${res.http?.status})`
              : res.status === 'dns_ok_unreachable'
                ? 'DNS OK · unreachable'
                : 'DNS not found',
        },
      }));
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setDomainBusy(null);
    }
  };

  const addVolume = async () => {
    if (!volPath.trim().startsWith('/')) {
      toast.err('Mount path must start with /');
      return;
    }
    setVolBusy(true);
    try {
      await api(`/services/${detail.id}/volumes`, {
        method: 'POST',
        body: { environmentId, name: volName.trim() || 'data', mountPath: volPath.trim() },
      });
      setVolName('');
      setVolPath('');
      toast.ok('Volume attached — redeploy to mount it');
      await onSaved();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setVolBusy(false);
    }
  };

  const deleteVolume = async () => {
    if (!deleteVolId) return;
    try {
      await api(`/volumes/${deleteVolId}`, { method: 'DELETE' });
      toast.ok('Volume removed');
      setDeleteVolId(null);
      await onSaved();
    } catch (e: any) {
      toast.err(e.message);
    }
  };

  const rotateWebhook = async () => {
    try {
      const res = await api<{ secret: string }>(`/services/${detail.id}/webhook/rotate-secret`, {
        method: 'POST',
      });
      setGeneratedSecret(res.secret);
      toast.ok('Generated new webhook secret — copy it now');
      await onSaved();
    } catch (e: any) {
      toast.err(e.message);
    }
  };

  const testWebhook = async () => {
    try {
      await api(`/services/${detail.id}/webhook/test`, { method: 'POST' });
      toast.ok('Simulated webhook ping recorded');
      const list = await api<any[]>(`/services/${detail.id}/webhook/deliveries`);
      setDeliveries(list);
    } catch (e: any) {
      toast.err(e.message);
    }
  };

  const cloneService = async () => {
    try {
      const cloned = await api<{ id: string; name: string }>(`/services/${detail.id}/clone`, {
        method: 'POST',
        body: { environmentId },
      });
      toast.ok(`Cloned as “${cloned.name}”`);
      onCloned?.(cloned.id);
    } catch (e: any) {
      toast.err(e.message);
    }
  };

  const removeService = async () => {
    setDeleting(true);
    try {
      await api(`/services/${detail.id}`, { method: 'DELETE' });
      toast.ok(`Deleted “${detail.name}”`);
      onDeleted();
    } catch (e: any) {
      toast.err(e.message);
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const webhookUrl = `${window.location.origin}/api/webhooks/github/${detail.id}`;

  return (
    <div className="space-y-5 pb-4">
      {/* General & Source */}
      <section className="space-y-3 rounded-[12px] border border-white/[0.095] bg-white/[0.038] p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-[13px] font-semibold text-ink-100">Source &amp; Runtime</h3>
          <button
            type="button"
            onClick={() => void cloneService()}
            className="inline-flex h-7 items-center gap-1 rounded-[7px] border border-white/[0.11] bg-white/[0.06] px-2.5 text-[11px] text-ink-300 hover:text-ink-100"
          >
            <Copy className="h-3 w-3" /> Clone service
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11.5px] text-ink-400">Service name</label>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 text-[12.5px] text-ink-100 focus:border-white/50"
            />
          </div>
          <div>
            <label className="mb-1 flex items-center justify-between text-[11.5px] text-ink-400">
              <span>Port</span>
              {form.port ? (
                <span className="font-mono text-[10px] text-ok-400">
                  set: {form.port}
                  {detail.activeDeployment && (detail.activeDeployment as any).port
                    ? ` · live: ${(detail.activeDeployment as any).port}`
                    : ''}
                </span>
              ) : (
                <span className="font-mono text-[10px] text-ink-500">NULL (no port)</span>
              )}
            </label>
            <div className="flex items-center gap-1.5">
              <input
                inputMode="numeric"
                value={portDraft}
                onChange={(e) => {
                  const v = e.target.value;
                  setPortDraft(v);
                  if (!v.trim()) setForm({ ...form, port: '' });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const n = Number(portDraft.trim());
                    if (!portDraft.trim()) {
                      setForm({ ...form, port: '' });
                      return;
                    }
                    if (!Number.isInteger(n) || n < 1 || n > 65535) {
                      toast.err('Port must be between 1 and 65535');
                      return;
                    }
                    setForm({ ...form, port: String(n) });
                    toast.ok(`Port set to ${n} — click Save to apply`);
                  }
                }}
                placeholder="No port"
                className="h-9 min-w-0 flex-1 rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12.5px] text-ink-100 placeholder-ink-500 focus:border-white/50"
              />
              <button
                type="button"
                onClick={() => {
                  const raw = portDraft.trim();
                  if (!raw) {
                    setForm({ ...form, port: '' });
                    toast.info('Port cleared (NULL)');
                    return;
                  }
                  const n = Number(raw);
                  if (!Number.isInteger(n) || n < 1 || n > 65535) {
                    toast.err('Port must be between 1 and 65535');
                    return;
                  }
                  setForm({ ...form, port: String(n) });
                  toast.ok(`Port set to ${n} — click Save to apply`);
                }}
                className={`h-9 shrink-0 rounded-[8px] border px-2.5 text-[11.5px] font-semibold transition ${
                  form.port && form.port === portDraft.trim()
                    ? 'border-ok-400/50 bg-ok-950/70 text-ok-300'
                    : 'border-white/[0.11] bg-white/[0.06] text-ink-200 hover:bg-white/[0.1] hover:text-ink-100'
                }`}
              >
                {form.port && form.port === portDraft.trim() ? 'OK ✓' : 'OK'}
              </button>
              {(form.port || portDraft) && (
                <button
                  type="button"
                  title="Clear port (set to NULL)"
                  aria-label="Clear port"
                  onClick={() => {
                    setPortDraft('');
                    setForm({ ...form, port: '' });
                  }}
                  className="flex h-9 w-8 shrink-0 items-center justify-center rounded-[8px] border border-white/[0.1] bg-black/40 text-ink-500 hover:border-err-400/40 hover:text-err-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <p className="mt-1 text-[10px] text-ink-500">
              Press <strong className="text-ink-300">OK</strong> to set a port. Otherwise it stays <code className="font-mono">NULL</code> (worker mode).
            </p>
          </div>
        </div>

        {detail.source_type === 'repo' ? (
          <>
            <div>
              <label className="mb-1 block text-[11.5px] text-ink-400">Repository URL</label>
              <input
                value={form.repoUrl}
                onChange={(e) => setForm({ ...form, repoUrl: e.target.value })}
                className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12px] text-ink-100 focus:border-white/50"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11.5px] text-ink-400">Branch</label>
                <input
                  value={form.branch}
                  onChange={(e) => setForm({ ...form, branch: e.target.value })}
                  className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 text-[12.5px] text-ink-100 focus:border-white/50"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] text-ink-400">Dockerfile path</label>
                <input
                  value={form.dockerfilePath}
                  onChange={(e) => setForm({ ...form, dockerfilePath: e.target.value })}
                  placeholder="auto-detect"
                  className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12px] text-ink-100 focus:border-white/50"
                />
              </div>
            </div>
          </>
        ) : (
          <div>
            <label className="mb-1 block text-[11.5px] text-ink-400">Docker image</label>
            <input
              value={form.image}
              onChange={(e) => setForm({ ...form, image: e.target.value })}
              className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12px] text-ink-100 focus:border-white/50"
            />
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11.5px] text-ink-400">Build command</label>
            <input
              value={form.buildCommand}
              onChange={(e) => setForm({ ...form, buildCommand: e.target.value })}
              placeholder="default"
              className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12px] text-ink-100 focus:border-white/50"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] text-ink-400">Start command</label>
            <input
              value={form.startCommand}
              onChange={(e) => setForm({ ...form, startCommand: e.target.value })}
              placeholder="image default"
              className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12px] text-ink-100 focus:border-white/50"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11.5px] text-ink-400">Health check</label>
            <select
              value={form.checkType}
              onChange={(e) => setForm({ ...form, checkType: e.target.value as any })}
              className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 text-[12px] text-ink-100"
            >
              <option value="http">HTTP</option>
              <option value="tcp">TCP</option>
              <option value="none">None</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] text-ink-400">Health path</label>
            <input
              value={form.healthcheckPath}
              onChange={(e) => setForm({ ...form, healthcheckPath: e.target.value })}
              className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12px] text-ink-100 focus:border-white/50"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] text-ink-400">Restart policy</label>
            <select
              value={form.restartPolicy}
              onChange={(e) => setForm({ ...form, restartPolicy: e.target.value as any })}
              className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 text-[12px] text-ink-100"
            >
              <option value="unless-stopped">unless-stopped</option>
              <option value="always">always</option>
              <option value="on-failure">on-failure (5x)</option>
              <option value="no">no</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11.5px] text-ink-400">CPU limit (vCPU)</label>
            <input
              value={form.cpuLimit}
              onChange={(e) => setForm({ ...form, cpuLimit: e.target.value })}
              placeholder="e.g. 0.5 or 2"
              className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12px] text-ink-100 focus:border-white/50"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] text-ink-400">Memory limit (MB)</label>
            <input
              value={form.memoryLimit}
              onChange={(e) => setForm({ ...form, memoryLimit: e.target.value })}
              placeholder="e.g. 512"
              className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12px] text-ink-100 focus:border-white/50"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-4 pt-1 text-[12px] text-ink-300">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={form.publicNetworking}
              onChange={(e) => setForm({ ...form, publicNetworking: e.target.checked })}
              className="h-3.5 w-3.5 accent-white"
            />
            Public networking (Traefik)
          </label>
          {detail.source_type === 'repo' && (
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={form.autoDeploy}
                onChange={(e) => setForm({ ...form, autoDeploy: e.target.checked })}
                className="h-3.5 w-3.5 accent-white"
              />
              Auto-deploy on webhook push
            </label>
          )}
        </div>
      </section>

      {/* Git / Docker Registry Credentials */}
      <section className="space-y-3 rounded-[12px] border border-white/[0.095] bg-white/[0.038] p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-100">
            <KeyRound className="h-4 w-4 text-ink-300" />
            {detail.source_type === 'repo' ? 'Git Credentials' : 'Docker Registry Credentials'}
          </div>
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              (detail.source_type === 'repo' ? detail.hasGitToken : detail.hasRegistryPassword)
                ? 'border-ok-900 bg-ok-950 text-ok-300'
                : 'border-white/[0.11] bg-white/[0.06] text-ink-400'
            }`}
          >
            {(detail.source_type === 'repo' ? detail.hasGitToken : detail.hasRegistryPassword)
              ? 'Encrypted & saved'
              : 'Public / None'}
          </span>
        </div>
        <p className="text-[11.5px] text-ink-400">
          {detail.source_type === 'repo'
            ? 'Authenticate private HTTPS clones (GitHub, GitLab, Bitbucket, Gitea). Tokens are AES-256-GCM encrypted and redacted from logs.'
            : 'Authenticate private image pulls (GHCR, Docker Hub, custom registries). Passwords are AES-256-GCM encrypted and redacted from logs.'}
        </p>

        {detail.source_type === 'repo' ? (
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11.5px] text-ink-400">Username (optional)</label>
                <input
                  value={form.gitUsername}
                  onChange={(e) => setForm({ ...form, gitUsername: e.target.value })}
                  placeholder="x-access-token / oauth2"
                  autoComplete="off"
                  className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 text-[12px] text-ink-100 placeholder-ink-500 focus:border-white/50"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] text-ink-400">Personal access token</label>
                <div className="relative">
                  <input
                    type={showCreds ? 'text' : 'password'}
                    value={gitToken}
                    onChange={(e) => {
                      setGitToken(e.target.value);
                      setClearGitToken(false);
                    }}
                    placeholder={detail.hasGitToken ? 'Saved — enter new token to replace' : 'ghp_... / glpat-...'}
                    autoComplete="new-password"
                    className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 pl-2.5 pr-9 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-white/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCreds((v) => !v)}
                    aria-label={showCreds ? 'Hide token' : 'Show token'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-500 hover:text-ink-200"
                  >
                    {showCreds ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>
            {detail.hasGitToken && (
              <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-ink-400">
                <input
                  type="checkbox"
                  checked={clearGitToken}
                  onChange={(e) => setClearGitToken(e.target.checked)}
                  className="h-3.5 w-3.5 accent-err-400"
                />
                Remove stored Git token on save
              </label>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            <div>
              <label className="mb-1 block text-[11.5px] text-ink-400">Registry server (optional)</label>
              <input
                value={form.registryServer}
                onChange={(e) => setForm({ ...form, registryServer: e.target.value })}
                placeholder="Auto from image (e.g. ghcr.io)"
                autoComplete="off"
                className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-white/50"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11.5px] text-ink-400">Username</label>
                <input
                  value={form.registryUsername}
                  onChange={(e) => setForm({ ...form, registryUsername: e.target.value })}
                  placeholder="docker / github username"
                  autoComplete="off"
                  className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 text-[12px] text-ink-100 placeholder-ink-500 focus:border-white/50"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] text-ink-400">Password / Access token</label>
                <div className="relative">
                  <input
                    type={showCreds ? 'text' : 'password'}
                    value={registryPassword}
                    onChange={(e) => {
                      setRegistryPassword(e.target.value);
                      setClearRegistryPassword(false);
                    }}
                    placeholder={
                      detail.hasRegistryPassword ? 'Saved — enter new to replace' : 'ghp_... / dckr_pat_...'
                    }
                    autoComplete="new-password"
                    className="h-9 w-full rounded-[8px] border border-white/[0.1] bg-black/40 pl-2.5 pr-9 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-white/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCreds((v) => !v)}
                    aria-label={showCreds ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-500 hover:text-ink-200"
                  >
                    {showCreds ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>
            {detail.hasRegistryPassword && (
              <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-ink-400">
                <input
                  type="checkbox"
                  checked={clearRegistryPassword}
                  onChange={(e) => setClearRegistryPassword(e.target.checked)}
                  className="h-3.5 w-3.5 accent-err-400"
                />
                Remove stored registry password on save
              </label>
            )}
          </div>
        )}
      </section>

      {/* Networking & Domains */}
      <section className="space-y-3 rounded-[12px] border border-white/[0.095] bg-white/[0.038] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-100">
            <Globe className="h-4 w-4 text-info-300" /> Networking &amp; Domains
          </div>
          {cfStatus && (
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                cfStatus.configured
                  ? 'border-ok-900 bg-ok-950 text-ok-300'
                  : 'border-white/[0.11] bg-white/[0.06] text-ink-400'
              }`}
            >
              {cfStatus.configured ? 'CF Auto-sync active' : 'CF Manual DNS'}
            </span>
          )}
        </div>
        {cfStatus && !cfStatus.configured && (
          <div className="rounded-[9px] border border-white/[0.1]/80 bg-ink-900/70 px-3 py-2 text-[11px] leading-relaxed text-ink-400">
            To auto-create Cloudflare Tunnel routes &amp; CNAME records when adding a domain, set{' '}
            <code className="rounded bg-ink-800 px-1 py-0.5 font-mono text-[10px] text-ink-200">
              {cfStatus.missing.join(', ')}
            </code>{' '}
            in <code className="font-mono text-ink-300">.env</code> (Account/Tunnel IDs auto-read from{' '}
            <code className="font-mono text-ink-300">CLOUDFLARE_TUNNEL_TOKEN</code>).
          </div>
        )}
        <div className="rounded-[9px] border border-white/[0.075] bg-ink-900 px-3 py-2 text-[11.5px]">
          <div className="text-[10px] uppercase tracking-wider text-ink-500">Private internal URL</div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <code className="truncate font-mono text-ok-300">{detail.internalUrl}</code>
            <button
              onClick={() => void copySafe(detail.internalUrl || '', toast, 'Copied internal URL')}
              className="text-ink-500 hover:text-ink-200"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        {!detail.public_networking && detail.host_port && (
          <div className="rounded-[9px] border border-white/[0.075] bg-ink-900 px-3 py-2 text-[11.5px]">
            <div className="text-[10px] uppercase tracking-wider text-ink-500">External TCP proxy</div>
            <code className="font-mono text-ink-200">
              {detail.host}:{detail.host_port}
            </code>
          </div>
        )}

        <div className="space-y-2">
          {detail.domains.map((dom) => {
            const v = verifyState[dom.id];
            const url = `https://${dom.host}`;
            const dnsOpen = openDnsId === dom.id;
            const inst = dom.dnsInstructions;
            return (
              <div
                key={dom.id}
                className="overflow-hidden rounded-[9px] border border-white/[0.09] bg-black/32"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 font-mono text-[12px] text-ink-100 hover:underline"
                    >
                      {dom.host} <ExternalLink className="h-3 w-3 text-ink-500" />
                    </a>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-ink-500">
                      <span>{dom.is_generated ? 'Auto-generated' : 'Custom'}</span>
                      {dom.cf_synced && (
                        <span className="rounded bg-ok-950 px-1.5 py-0.5 text-ok-300">CF synced</span>
                      )}
                      {dom.cf_sync_error && !dom.cf_synced && (
                        <span className="max-w-[200px] truncate text-err-300" title={dom.cf_sync_error}>
                          CF error
                        </span>
                      )}
                      {(v || dom.last_verify_status) && (
                        <span
                          className={
                            (v?.status || dom.last_verify_status) === 'verified'
                              ? 'text-ok-400'
                              : 'text-warn-300'
                          }
                        >
                          {v?.label || dom.last_verify_status}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {cfStatus?.configured && (
                      <button
                        disabled={domainBusy === `cf:${dom.id}`}
                        onClick={() => void syncDomainCf(dom.id, dom.host)}
                        title="Sync Tunnel ingress + DNS CNAME to Cloudflare"
                        className="inline-flex h-7 items-center gap-1 rounded-[7px] border border-white/[0.11] bg-white/[0.06] px-2 text-[11px] text-ink-200 hover:bg-white/[0.1] disabled:opacity-40"
                      >
                        {domainBusy === `cf:${dom.id}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3 w-3" />
                        )}
                        Sync CF
                      </button>
                    )}
                    <button
                      onClick={() => setOpenDnsId(dnsOpen ? null : dom.id)}
                      className={`inline-flex h-7 items-center rounded-[7px] border px-2 text-[11px] transition ${
                        dnsOpen
                          ? 'border-white/40 bg-ink-750 text-ink-100'
                          : 'border-white/[0.11] bg-white/[0.06] text-ink-400 hover:text-ink-100'
                      }`}
                    >
                      DNS
                    </button>
                    <button
                      disabled={domainBusy === dom.id}
                      onClick={() => void verifyDomain(dom.id)}
                      className="inline-flex h-7 items-center gap-1 rounded-[7px] border border-white/[0.11] bg-white/[0.06] px-2 text-[11px] text-ink-300 hover:text-ink-100 disabled:opacity-40"
                    >
                      {domainBusy === dom.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3 w-3" />
                      )}
                      Verify
                    </button>
                    <button
                      onClick={async () => {
                        await api(`/domains/${dom.id}`, { method: 'DELETE' });
                        toast.ok(
                          cfStatus?.configured ? 'Domain & Cloudflare route removed' : 'Domain removed'
                        );
                        await onSaved();
                      }}
                      className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-white/[0.11] bg-white/[0.06] text-ink-500 hover:text-err-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {dnsOpen && inst && (
                  <div className="space-y-2 border-t border-white/[0.075] bg-ink-950/70 px-3 py-2.5 text-[11px]">
                    {dom.cf_sync_error && (
                      <div className="rounded-[7px] border border-err-400/25 bg-err-950 px-2.5 py-1.5 text-err-300">
                        Cloudflare sync error: {dom.cf_sync_error}
                      </div>
                    )}
                    {inst.cnameTarget && (
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[9.5px] uppercase tracking-wider text-ink-500">
                            CNAME Record ({inst.cnameName}) → Tunnel Target
                          </div>
                          <code className="block truncate font-mono text-ink-200">
                            {inst.cnameTarget}
                          </code>
                        </div>
                        <button
                          onClick={() => void copySafe(inst.cnameTarget || '', toast, 'Copied CNAME target')}
                          className="shrink-0 rounded p-1 text-ink-500 hover:text-ink-100"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[9.5px] uppercase tracking-wider text-ink-500">
                          Tunnel Public Hostname Origin
                        </div>
                        <code className="block truncate font-mono text-ink-200">
                          {inst.originUrl}
                          {inst.servicePort ? ` → service :${inst.servicePort}` : ''}
                        </code>
                        <div className="mt-0.5 text-[10px] text-ink-500">
                          Routes through Traefik edge to your service port so multiple services can share ports safely.
                        </div>
                      </div>
                      <button
                        onClick={() => void copySafe(inst.originUrl, toast, 'Copied origin URL')}
                        className="shrink-0 rounded p-1 text-ink-500 hover:text-ink-100"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[9.5px] uppercase tracking-wider text-ink-500">
                          Optional Verification TXT ({inst.txtName})
                        </div>
                        <code className="block truncate font-mono text-ink-400">{inst.txtValue}</code>
                      </div>
                      <button
                        onClick={() => void copySafe(inst.txtValue, toast, 'Copied TXT value')}
                        className="shrink-0 rounded p-1 text-ink-500 hover:text-ink-100"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex gap-2">
          <input
            value={newDomain}
            onChange={(e) => setNewDomain(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void addDomain();
              }
            }}
            placeholder="app.yourdomain.com"
            className="h-9 flex-1 rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12px] text-ink-100 placeholder-ink-500 focus:border-white/50"
          />
          <button
            disabled={domainBusy === 'add' || !newDomain.trim()}
            onClick={() => void addDomain()}
            className="h-9 rounded-[8px] border border-white/[0.11] bg-white/[0.06] px-3 text-[12px] font-medium text-ink-100 hover:bg-white/[0.1] disabled:opacity-40"
          >
            {domainBusy === 'add' ? 'Adding…' : 'Add'}
          </button>
        </div>
      </section>

      {/* Volumes */}
      <section className="space-y-3 rounded-[12px] border border-white/[0.095] bg-white/[0.038] p-4">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-100">
          <HardDrive className="h-4 w-4 text-warn-300" /> Persistent Volumes
        </div>
        {detail.volumes.length > 0 && (
          <div className="space-y-1.5">
            {detail.volumes.map((v) => (
              <div
                key={v.id}
                className="flex items-center justify-between rounded-[9px] border border-white/[0.09] bg-black/32 px-3 py-2 text-[12px]"
              >
                <div>
                  <span className="font-medium text-ink-100">{v.name}</span>
                  <span className="ml-2 font-mono text-[11px] text-ink-400">{v.mount_path}</span>
                </div>
                <button
                  onClick={() => setDeleteVolId(v.id)}
                  className="rounded p-1 text-ink-500 hover:text-err-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="grid grid-cols-[1fr_1.4fr_auto] gap-2">
          <input
            value={volName}
            onChange={(e) => setVolName(e.target.value)}
            placeholder="data"
            className="h-9 rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 text-[12px] text-ink-100 focus:border-white/50"
          />
          <input
            value={volPath}
            onChange={(e) => setVolPath(e.target.value)}
            placeholder="/var/lib/data"
            className="h-9 rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 font-mono text-[12px] text-ink-100 focus:border-white/50"
          />
          <button
            disabled={volBusy || !volPath.trim()}
            onClick={() => void addVolume()}
            className="h-9 rounded-[8px] border border-white/[0.11] bg-white/[0.06] px-3 text-[12px] font-medium text-ink-100 hover:bg-white/[0.1] disabled:opacity-40"
          >
            {volBusy ? '…' : 'Attach'}
          </button>
        </div>
      </section>

      {/* GitHub Webhook */}
      {detail.source_type === 'repo' && (
        <section className="space-y-3 rounded-[12px] border border-white/[0.095] bg-white/[0.038] p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-100">
              <Webhook className="h-4 w-4 text-white" /> GitHub Webhook
            </div>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                detail.hasWebhookSecret
                  ? 'border-ok-900 bg-ok-950 text-ok-300'
                  : 'border-warn-950 bg-warn-950 text-warn-300'
              }`}
            >
              {detail.hasWebhookSecret ? 'HMAC signed' : 'Unsigned'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-[8px] border border-white/[0.1] bg-black/40 px-3 py-2 font-mono text-[11px] text-ink-300">
            <span className="truncate">{webhookUrl}</span>
            <button onClick={() => void copySafe(webhookUrl, toast, 'Copied webhook URL')}>
              <Copy className="h-3.5 w-3.5 text-ink-500 hover:text-ink-100" />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="password"
              value={webhookSecret}
              onChange={(e) => {
                setWebhookSecret(e.target.value);
                setClearSecret(false);
              }}
              placeholder={detail.hasWebhookSecret ? 'Enter new secret to replace' : 'Set HMAC secret'}
              className="h-9 min-w-[180px] flex-1 rounded-[8px] border border-white/[0.1] bg-black/40 px-2.5 text-[12px] text-ink-100 focus:border-white/50"
            />
            <button
              type="button"
              onClick={() => void rotateWebhook()}
              className="h-9 rounded-[8px] border border-white/[0.11] bg-white/[0.06] px-2.5 text-[11.5px] text-ink-200 hover:bg-white/[0.1]"
            >
              Generate
            </button>
            <button
              type="button"
              onClick={() => void testWebhook()}
              className="h-9 rounded-[8px] border border-white/[0.11] bg-white/[0.06] px-2.5 text-[11.5px] text-ink-200 hover:bg-white/[0.1]"
            >
              Test ping
            </button>
          </div>
          {generatedSecret && (
            <div className="flex items-center justify-between gap-2 rounded-[8px] border border-ok-900 bg-ok-950 px-3 py-2 text-[11.5px] text-ok-300">
              <span className="truncate font-mono">New secret: {generatedSecret}</span>
              <button onClick={() => void copySafe(generatedSecret, toast, 'Copied secret')}>
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {detail.hasWebhookSecret && (
            <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-ink-400">
              <input
                type="checkbox"
                checked={clearSecret}
                onChange={(e) => setClearSecret(e.target.checked)}
                className="h-3.5 w-3.5 accent-err-400"
              />
              Remove stored webhook secret on save
            </label>
          )}
          {deliveries.length > 0 && (
            <div className="space-y-1 border-t border-white/[0.065] pt-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-ink-500">
                Recent deliveries
              </div>
              {deliveries.slice(0, 5).map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-2 text-[11px] text-ink-400"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    {d.status === 'ok' || d.status === 'deployed' ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-ok-400" />
                    ) : (
                      <XCircle className="h-3 w-3 shrink-0 text-warn-300" />
                    )}
                    <span className="font-mono text-ink-300">{d.event}</span>
                    <span className="truncate">{d.detail}</span>
                  </span>
                  <span className="shrink-0 text-ink-500">{timeAgo(d.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Danger zone */}
      <section className="rounded-[12px] border border-err-400/25 bg-err-950/35 p-4">
        <div className="text-[13px] font-semibold text-err-300">Danger zone</div>
        <p className="mt-1 text-[12px] text-ink-400">
          Stops and removes this service’s containers, deployments, and persistent volumes across all environments.
        </p>
        <button
          onClick={() => setConfirmDelete(true)}
          className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-err-400/35 bg-err-950 px-3 text-[12px] font-medium text-err-300 hover:bg-err-400/15"
        >
          <Trash2 className="h-3.5 w-3.5" /> Delete service
        </button>
      </section>

      {/* Sticky save bar */}
      <div className="sticky bottom-0 z-10 flex items-center justify-between rounded-[11px] border border-[#a1a39a]/20 bg-[#181b1c]/95 px-3.5 py-2.5 shadow-[0_-10px_28px_rgba(0,0,0,0.58)] backdrop-blur-xl">
        <span className={`text-[11.5px] ${dirty ? 'text-warn-300' : 'text-ink-500'}`}>
          {dirty ? 'Unsaved settings changes' : 'All changes saved'}
        </span>
        <button
          disabled={saving || !dirty}
          onClick={() => void save()}
          className="btn-primary btn-sheen inline-flex h-8 items-center gap-1.5 rounded-[9px] px-4 text-[12px] font-semibold text-ink-950 disabled:opacity-40"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Save settings
        </button>
      </div>

      <ConfirmDialog
        open={deleteVolId !== null}
        title="Remove volume?"
        description="Detaches and deletes this Docker volume permanently. Stop the service first if it is currently mounted."
        confirmLabel="Remove volume"
        danger
        onConfirm={() => void deleteVolume()}
        onCancel={() => setDeleteVolId(null)}
      />

      <ConfirmDialog
        open={confirmDelete}
        title={`Delete service “${detail.name}”?`}
        description="This permanently destroys all deployments, variables, domains, and volumes for this service."
        confirmLabel="Delete service"
        danger
        busy={deleting}
        onConfirm={() => void removeService()}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
