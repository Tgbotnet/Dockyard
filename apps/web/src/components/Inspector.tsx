import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings as SettingsIcon,
  Square,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { api, formatBytes, statusStyle, timeAgo } from '../api';
import { serializeEnvFile, parseEnvFile, internalHostname } from '@railclone/shared';
import type { ServiceDetail, Deployment } from '../types';
import Sparkline from './Sparkline';

interface Props {
  serviceId: string;
  environmentId: string;
  envName: string;
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onClose: () => void;
  onOpenLogs: (deploymentId: string, isActive: boolean, title: string) => void;
  onChanged: () => void;
}

export type InspectorTab = 'deployments' | 'variables' | 'metrics' | 'settings';

const TABS: { id: InspectorTab; label: string; icon: React.ReactNode }[] = [
  { id: 'deployments', label: 'Deployments', icon: <RotateCcw size={13} /> },
  { id: 'variables', label: 'Variables', icon: <KeyRound size={13} /> },
  { id: 'metrics', label: 'Metrics', icon: <Zap size={13} /> },
  { id: 'settings', label: 'Settings', icon: <SettingsIcon size={13} /> },
];

const BTN_PRIMARY =
  'btn-primary btn-sheen flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] px-3 text-[12px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40';
const BTN_GHOST =
  'flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] border border-ink-700 px-3 text-[12px] text-ink-300 transition-colors duration-150 hover:border-ink-600 hover:bg-ink-800 hover:text-ink-100 disabled:cursor-not-allowed disabled:opacity-40';
const BTN_SMALL =
  'flex h-7 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900 px-2.5 text-[11px] text-ink-300 transition-colors duration-150 hover:border-ink-600 hover:text-ink-100 disabled:opacity-50';
const FIELD =
  'h-9 w-full rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12px] text-ink-100 placeholder-ink-500 transition-colors duration-150 focus:border-brand-400';
const FIELD_MONO = `${FIELD} font-mono text-[11px]`;
const LABEL = 'mb-1.5 block text-[12px] font-medium text-ink-400';

function StatusBadge({ status, small }: { status?: string; small?: boolean }) {
  const st = statusStyle(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg font-medium ${st.bg} ${st.text} ${
        small ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-[12px]'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
      {st.label}
    </span>
  );
}

export default function Inspector({
  serviceId,
  environmentId,
  envName,
  tab,
  onTabChange,
  onClose,
  onOpenLogs,
  onChanged,
}: Props) {
  const [detail, setDetail] = useState<ServiceDetail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<ServiceDetail>(`/services/${serviceId}?environmentId=${environmentId}`);
      setDetail(d);
    } catch (err: any) {
      /* keep last known detail */
    }
  }, [serviceId, environmentId]);

  useEffect(() => {
    setDetail(null);
    setNotice(null);
    void load();
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const act = async (label: string, fn: () => Promise<any>) => {
    setBusy(label);
    setNotice(null);
    try {
      await fn();
      await load();
      onChanged();
    } catch (err: any) {
      setNotice({ kind: 'err', text: err.message });
      // Refresh in case the service disappeared.
      void load();
    } finally {
      setBusy(null);
    }
  };

  const deploy = () => act('deploy', () => api(`/services/${serviceId}/deploy`, { method: 'POST', body: { environmentId } }));
  const stop = () => act('stop', () => api(`/services/${serviceId}/stop`, { method: 'POST', body: { environmentId } }));
  const restart = () =>
    act('restart', () => api(`/services/${serviceId}/restart`, { method: 'POST', body: { environmentId } }));

  if (!detail) {
    return (
      <div className="animate-slide-in-right fixed right-0 top-0 z-30 flex h-full w-full max-w-[640px] flex-col border-l border-ink-700 bg-ink-900 shadow-[-24px_0_60px_rgba(5,3,12,0.6)]">
        <div className="flex items-center justify-between px-4 py-5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="skeleton h-10 w-10 rounded-[10px]" />
            <div className="skeleton h-5 w-36 rounded" />
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100">
            <X size={17} />
          </button>
        </div>
        <div className="flex flex-1 items-center justify-center text-[12px] text-ink-400">Loading service…</div>
      </div>
    );
  }

  const status = detail.activeDeployment?.status || detail.deployments[0]?.status || 'idle';
  const isActive = Boolean(detail.activeDeployment);
  const Icon = detail.check_type === 'tcp' ? Database : detail.source_type === 'repo' ? Zap : Globe;

  return (
    <aside className="animate-slide-in-right fixed right-0 top-0 z-30 flex h-full w-full max-w-[640px] flex-col border-l border-ink-700 bg-ink-900 shadow-[-24px_0_60px_rgba(5,3,12,0.6)]">
      {/* Header */}
      <div className="px-4 pt-4 sm:px-6 sm:pt-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-ink-700 bg-ink-850 text-brand-300">
              <Icon size={19} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate font-display text-[19px] font-semibold leading-7 tracking-[-0.015em] text-ink-100 sm:text-[22px]">
                  {detail.name}
                </h2>
                <StatusBadge status={status} small />
              </div>
              <div className="mt-0.5 truncate text-[12px] text-ink-400">
                {detail.source_type === 'repo' ? detail.repo_url : detail.image}
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 text-ink-400 transition-colors duration-150 hover:bg-ink-800 hover:text-ink-100"
          >
            <X size={17} />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button onClick={deploy} disabled={busy !== null} className={BTN_PRIMARY}>
            <Play size={12} /> {busy === 'deploy' ? 'Deploying…' : detail.lastGoodImage ? 'Redeploy' : 'Deploy'}
          </button>
          <button onClick={restart} disabled={busy !== null || !detail.lastGoodImage} className={BTN_GHOST}>
            <RotateCcw size={12} /> {busy === 'restart' ? 'Restarting…' : 'Restart'}
          </button>
          <button
            onClick={stop}
            disabled={busy !== null || !isActive}
            className={`${BTN_GHOST} hover:border-err-400/50 hover:bg-err-950 hover:text-err-300`}
          >
            <Square size={11} /> {busy === 'stop' ? 'Stopping…' : 'Stop'}
          </button>
          {detail.activeDeployment && (
            <button
              onClick={() => onOpenLogs(detail.activeDeployment!.id, true, `${detail.name} · live logs`)}
              className={BTN_GHOST}
            >
              <Terminal size={12} /> Logs
            </button>
          )}
        </div>

        {notice && (
          <div
            className={`animate-pop-in mt-3 rounded-lg border px-3 py-2 text-[12px] ${
              notice.kind === 'ok'
                ? 'border-ok-400/25 bg-ok-950 text-ok-300'
                : 'border-err-400/30 bg-err-950 text-err-300'
            }`}
          >
            {notice.text}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="mt-3 flex gap-3 overflow-x-auto border-b border-ink-700 px-3 sm:gap-7 sm:px-6">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => onTabChange(t.id)}
            data-active={tab === t.id}
            className={`tab-underline relative flex shrink-0 items-center gap-1.5 whitespace-nowrap pb-3 pt-2 text-[12px] transition-colors duration-150 sm:text-[13px] ${
              tab === t.id ? 'font-medium text-ink-100' : 'text-ink-400 hover:text-ink-200'
            }`}
          >
            <span className={tab === t.id ? 'text-brand-400' : 'text-ink-500'}>{t.icon}</span>
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto">
        <div key={tab} className="animate-fade-in">
        {tab === 'deployments' && (
          <DeploymentsTab
            detail={detail}
            busy={busy}
            onOpenLogs={onOpenLogs}
            onRollback={(dep) =>
              act('rollback', () => api(`/services/${serviceId}/rollback`, { method: 'POST', body: { deploymentId: dep.id } }))
            }
            onDelete={(dep) => {
              if (!confirm(`Delete deployment ${dep.id.slice(0, 8)}? Its logs will be removed too.`)) return;
              void act('delete', () => api(`/deployments/${dep.id}`, { method: 'DELETE' }));
            }}
          />
        )}
        {tab === 'variables' && (
          <VariablesTab
            serviceId={serviceId}
            environmentId={environmentId}
            envName={envName}
            onNotice={setNotice}
          />
        )}
        {tab === 'metrics' && <MetricsTab serviceId={serviceId} environmentId={environmentId} />}
        {tab === 'settings' && (
          <SettingsTab
            detail={detail}
            envName={envName}
            busy={busy}
            onChanged={async () => {
              await load();
              onChanged();
            }}
            onDeleted={() => {
              onClose();
              onChanged();
            }}
            onNotice={setNotice}
          />
        )}
        </div>
      </div>
    </aside>
  );
}

/* ---------------------------------- Deployments ---------------------------------- */

function DeploymentsTab({
  detail,
  busy,
  onOpenLogs,
  onRollback,
  onDelete,
}: {
  detail: ServiceDetail;
  busy: string | null;
  onOpenLogs: (deploymentId: string, isActive: boolean, title: string) => void;
  onRollback: (dep: Deployment) => void;
  onDelete: (dep: Deployment) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);

  if (detail.deployments.length === 0) {
    return (
      <div className="px-6 py-12 text-center text-[12px] text-ink-400">
        No deployments yet. Click <span className="text-ink-200">Deploy</span> to build and run this service.
      </div>
    );
  }

  const dep = detail.deployments.find((d) => d.id === selected) || detail.deployments[0];

  return (
    <div className="flex h-full min-h-0 flex-col sm:flex-row">
      {/* Rail: the deployment list, newest first */}
      <div className="shrink-0 border-b border-ink-800 sm:w-[190px] sm:border-b-0 sm:border-r">
        <div className="px-3 pb-1.5 pt-3 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-500">
          Deployments
        </div>
        <div className="max-h-[168px] overflow-y-auto sm:max-h-none">
          {detail.deployments.map((d) => {
            const active = d.status === 'active';
            const isSel = d.id === dep.id;
            const st = statusStyle(d.status);
            return (
              <button
                key={d.id}
                onClick={() => setSelected(d.id)}
                className={`flex w-full items-center gap-2 border-l-2 px-3 py-2 text-left transition-colors duration-150 ${
                  isSel
                    ? 'border-brand-400 bg-ink-800'
                    : 'border-transparent hover:bg-ink-800/50'
                }`}
              >
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${st.dot} ${active ? 'status-pulse' : ''}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[11px] text-ink-200">{d.id.slice(0, 8)}</span>
                  <span className={`block truncate text-[10px] ${st.text}`}>
                    {st.label} · {timeAgo(d.created_at)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Detail pane for the selected deployment */}
      <div key={dep.id} className="animate-fade-in min-w-0 flex-1 space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <StatusBadge status={dep.status} small />
            <span className="font-mono text-[11px] text-ink-500">{dep.id.slice(0, 8)}</span>
          </div>
          <span className="text-[12px] text-ink-400">{timeAgo(dep.created_at)}</span>
        </div>

        {dep.error && (
          <div className="flex items-start gap-2 rounded-md border border-err-400/25 bg-err-950 px-2.5 py-2 text-[11px] text-err-300">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            <span className="line-clamp-4 break-words">{dep.error}</span>
          </div>
        )}

        <div className="space-y-1 rounded-[10px] border border-ink-800 bg-ink-900 px-3 py-2.5">
          {dep.image_tag && (
            <div className="flex gap-2 text-[11px]">
              <span className="w-16 shrink-0 text-ink-500">Image</span>
              <span className="min-w-0 flex-1 truncate font-mono text-ink-300">{dep.image_tag}</span>
            </div>
          )}
          {(dep.commit_message || dep.commit_sha) && (
            <div className="flex gap-2 text-[11px]">
              <span className="w-16 shrink-0 text-ink-500">Commit</span>
              <span className="min-w-0 flex-1 truncate text-ink-300">
                {dep.commit_sha && <span className="font-mono text-brand-300">{dep.commit_sha.slice(0, 7)}</span>}{' '}
                {dep.commit_message}
              </span>
            </div>
          )}
          {dep.container_name && (
            <div className="flex gap-2 text-[11px]">
              <span className="w-16 shrink-0 text-ink-500">Container</span>
              <span className="min-w-0 flex-1 truncate font-mono text-ink-400">{dep.container_name}</span>
            </div>
          )}
          {dep.started_at && (
            <div className="flex gap-2 text-[11px]">
              <span className="w-16 shrink-0 text-ink-500">Started</span>
              <span className="min-w-0 flex-1 truncate text-ink-400">{new Date(dep.started_at).toLocaleString()}</span>
            </div>
          )}
          {dep.finished_at && (
            <div className="flex gap-2 text-[11px]">
              <span className="w-16 shrink-0 text-ink-500">Finished</span>
              <span className="min-w-0 flex-1 truncate text-ink-400">{new Date(dep.finished_at).toLocaleString()}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => onOpenLogs(dep.id, dep.status === 'active', `${detail.name} · deployment ${dep.id.slice(0, 8)}`)}
            className={BTN_SMALL}
          >
            <Terminal size={11} /> Logs
          </button>
          {Boolean(dep.image_tag) && dep.status !== 'active' && dep.status !== 'rolled_back' && (
            <button
              onClick={() => onRollback(dep)}
              disabled={busy === 'rollback'}
              className={`${BTN_SMALL} hover:border-brand-400/50 hover:text-brand-300`}
            >
              <RotateCcw size={11} /> Rollback
            </button>
          )}
          {dep.status === 'rolled_back' && (
            <span className="text-[11px] text-brand-300/80">superseded by rollback</span>
          )}
          {dep.status !== 'active' && (
            <button
              onClick={() => onDelete(dep)}
              disabled={busy !== null}
              className={`${BTN_SMALL} ml-auto hover:border-err-400/50 hover:bg-err-950 hover:text-err-300`}
              title="Delete this deployment"
            >
              <Trash2 size={11} /> Delete
            </button>
          )}
        </div>

        <button
          onClick={() => onOpenLogs(dep.id, dep.status === 'active', `${detail.name} · logs`)}
          className="w-full rounded-[10px] border border-dashed border-ink-700 px-3 py-2 text-left text-[11px] text-ink-500 transition-colors duration-150 hover:border-ink-600 hover:text-ink-300"
        >
          Open build + runtime logs for this deployment →
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------- Variables ---------------------------------- */

interface VarRow {
  key: string;
  value: string;
}

function rowsFrom(obj: Record<string, string>): VarRow[] {
  return Object.entries(obj || {}).map(([key, value]) => ({ key, value }));
}

function rowsToObj(rows: VarRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) {
    const k = r.key.trim();
    if (k) out[k] = r.value;
  }
  return out;
}

function VariablesTab({
  serviceId,
  environmentId,
  envName,
  onNotice,
}: {
  serviceId: string;
  environmentId: string;
  envName: string;
  onNotice: (n: { kind: 'ok' | 'err'; text: string }) => void;
}) {
  const [data, setData] = useState<any>(null);
  const [mode, setMode] = useState<'kv' | 'raw'>('kv');
  const [rows, setRows] = useState<VarRow[]>([]);
  const [raw, setRaw] = useState('');
  const [sharedRows, setSharedRows] = useState<VarRow[]>([]);
  const [showShared, setShowShared] = useState(false);
  const [showResolved, setShowResolved] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  // Values are hidden by default — one reveal toggle per row, plus one for the
  // resolved view and one for the raw .env editor.
  const [reveal, setReveal] = useState<Record<number, boolean>>({});
  const [revealShared, setRevealShared] = useState<Record<number, boolean>>({});
  const [revealResolved, setRevealResolved] = useState(false);
  const [revealRaw, setRevealRaw] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api(`/services/${serviceId}/variables?environmentId=${environmentId}`);
      setData(d);
      setRows(rowsFrom(d.variables));
      setRaw(serializeEnvFile(d.variables));
      setSharedRows(rowsFrom(d.shared));
    } catch (err: any) {
      onNotice({ kind: 'err', text: err.message });
    }
  }, [serviceId, environmentId, onNotice]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data) return <div className="p-6 text-[12px] text-ink-400">Loading variables…</div>;

  const saved = data.variables as Record<string, string>;
  const dirty =
    mode === 'kv'
      ? JSON.stringify(rowsToObj(rows)) !== JSON.stringify(saved)
      : JSON.stringify(parseEnvFile(raw)) !== JSON.stringify(saved);

  async function saveService() {
    setSaving('service');
    try {
      if (mode === 'kv') {
        await api(`/services/${serviceId}/variables`, {
          method: 'PUT',
          body: { environmentId, variables: rowsToObj(rows) },
        });
      } else {
        await api(`/services/${serviceId}/variables`, { method: 'PUT', body: { environmentId, raw } });
      }
      await load();
      onNotice({ kind: 'ok', text: 'Service variables saved.' });
    } catch (err: any) {
      onNotice({ kind: 'err', text: err.message });
    } finally {
      setSaving(null);
    }
  }

  async function saveShared() {
    setSaving('shared');
    try {
      await api(`/environments/${environmentId}/shared-variables`, {
        method: 'PUT',
        body: { variables: rowsToObj(sharedRows) },
      });
      await load();
      onNotice({ kind: 'ok', text: 'Shared variables saved.' });
    } catch (err: any) {
      onNotice({ kind: 'err', text: err.message });
    } finally {
      setSaving(null);
    }
  }

  const resolvedKeys = Object.keys(data.resolved || {});
  const specialKeys = Object.keys(data.specials || {});

  return (
    <div className="space-y-3 p-4">
      <section className="rounded-[10px] border border-ink-800 bg-ink-850 p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-100">
            <KeyRound size={14} className="text-brand-300" /> Service variables
          </div>
          <div className="flex rounded-md border border-ink-700 bg-ink-900 p-0.5 text-[11px]">
            <button
              onClick={() => setMode('kv')}
              className={`rounded px-2.5 py-1 transition-colors ${
                mode === 'kv' ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-100'
              }`}
            >
              Key / value
            </button>
            <button
              onClick={() => {
                if (mode === 'kv') {
                  setRaw(serializeEnvFile(rowsToObj(rows)));
                } else {
                  setRows(rowsFrom(parseEnvFile(raw)));
                }
                setMode(mode === 'kv' ? 'raw' : 'kv');
              }}
              className={`rounded px-2.5 py-1 transition-colors ${
                mode === 'raw' ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-100'
              }`}
            >
              Raw .env
            </button>
          </div>
        </div>

        {mode === 'kv' ? (
          <div className="space-y-2">
            {rows.length === 0 && (
              <div className="rounded-md border border-dashed border-ink-700 px-3 py-4 text-center text-[12px] text-ink-500">
                No variables. Use <span className="font-mono text-ink-300">$&#123;&#123;Service.VAR&#125;&#125;</span> to
                reference other services.
              </div>
            )}
            {rows.map((r, i) => {
              const err = data.errors?.[r.key.trim()];
              return (
                <div key={i}>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={r.key}
                      onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))}
                      placeholder="KEY"
                      className="h-8 w-2/5 rounded-md border border-ink-700 bg-ink-800 px-2 font-mono text-[11px] uppercase text-ink-100 placeholder-ink-500 transition-colors focus:border-brand-400"
                    />
                    <input
                      value={r.value}
                      type={reveal[i] ? 'text' : 'password'}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                      placeholder="value"
                      className="h-8 flex-1 rounded-md border border-ink-700 bg-ink-800 px-2 font-mono text-[11px] text-ink-100 placeholder-ink-500 transition-colors focus:border-brand-400"
                    />
                    <button
                      onClick={() => setReveal((s) => ({ ...s, [i]: !s[i] }))}
                      className="rounded-md p-1.5 text-ink-500 transition-colors hover:bg-ink-800 hover:text-ink-200"
                      title={reveal[i] ? 'Hide value' : 'Show value'}
                    >
                      {reveal[i] ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                    <button
                      onClick={() => setRows(rows.filter((_, j) => j !== i))}
                      className="rounded-md p-1.5 text-ink-500 transition-colors hover:bg-err-950 hover:text-err-300"
                      title="Remove variable"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  {err && <div className="mt-1 pl-0.5 text-[11px] text-warn-300">⚠ {err}</div>}
                </div>
              );
            })}
            <div className="flex items-center gap-2 pt-1">
              <button onClick={() => setRows([...rows, { key: '', value: '' }])} className={BTN_SMALL}>
                <Plus size={11} /> Add variable
              </button>
              <button
                onClick={saveService}
                disabled={saving !== null || !dirty}
                className={`${BTN_PRIMARY} ml-auto h-7 px-2.5 text-[11px]`}
              >
                <Save size={11} /> {saving === 'service' ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        ) : (
          <div>
            <textarea
              value={
                revealRaw
                  ? raw
                  : raw.replace(
                      /^([^=#\n]+)=(.+)$/gm,
                      (_m, k, v) => `${k}=${'•'.repeat(Math.min(Math.max(String(v).length, 4), 16))}`
                    )
              }
              onFocus={() => setRevealRaw(true)}
              onChange={(e) => setRaw(e.target.value)}
              spellCheck={false}
              rows={9}
              placeholder={'DATABASE_URL=postgres://...\nAPI_KEY=${{shared.API_KEY}}\nNODE_ENV=production'}
              className="w-full resize-y rounded-md border border-ink-700 bg-ink-800 p-3 font-mono text-[11px] leading-relaxed text-ink-100 placeholder-ink-600 transition-colors focus:border-brand-400"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <button
                onClick={() => setRevealRaw((s) => !s)}
                className="flex items-center gap-1 rounded-md border border-ink-700 px-2 py-1 text-[10px] text-ink-300 transition-colors hover:bg-ink-800"
              >
                {revealRaw ? <EyeOff size={11} /> : <Eye size={11} />}
                {revealRaw ? 'Hide values' : 'Show values'}
              </button>
              <button
                onClick={saveService}
                disabled={saving !== null || !dirty}
                className={`${BTN_PRIMARY} h-7 px-2.5 text-[11px]`}
              >
                <Save size={11} /> {saving === 'service' ? 'Saving…' : 'Save .env'}
              </button>
            </div>
          </div>
        )}
        <p className="mt-3 text-[11px] leading-4 text-ink-500">
          Values are encrypted at rest (AES-256-GCM). Reference other services with{' '}
          <code className="rounded bg-ink-800 px-1 font-mono text-[10px] text-ink-300">$&#123;&#123;name.VAR&#125;&#125;</code>{' '}
          and shared variables with{' '}
          <code className="rounded bg-ink-800 px-1 font-mono text-[10px] text-ink-300">$&#123;&#123;shared.VAR&#125;&#125;</code>.
        </p>
      </section>

      <section className="rounded-[10px] border border-ink-800 bg-ink-850">
        <button
          onClick={() => setShowShared((s) => !s)}
          className="flex w-full items-center justify-between px-4 py-3 text-[13px] font-semibold text-ink-100"
        >
          <span className="flex items-center gap-2">
            <Globe size={14} className="text-info-300" /> Shared variables
            <span className="text-[11px] font-normal text-ink-500">environment: {envName}</span>
          </span>
          {showShared ? <ChevronUp size={15} className="text-ink-400" /> : <ChevronDown size={15} className="text-ink-400" />}
        </button>
        {showShared && (
          <div className="space-y-2 border-t border-ink-800 p-4">
            {sharedRows.length === 0 && <div className="text-[12px] text-ink-500">No shared variables yet.</div>}
            {sharedRows.map((r, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <input
                  value={r.key}
                  onChange={(e) => setSharedRows(sharedRows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))}
                  placeholder="KEY"
                  className="h-8 w-2/5 rounded-md border border-ink-700 bg-ink-800 px-2 font-mono text-[11px] uppercase text-ink-100 placeholder-ink-500 transition-colors focus:border-brand-400"
                />
                <input
                  value={r.value}
                  type={revealShared[i] ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => setSharedRows(sharedRows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                  placeholder="value shared by all services"
                  className="h-8 flex-1 rounded-md border border-ink-700 bg-ink-800 px-2 font-mono text-[11px] text-ink-100 placeholder-ink-500 transition-colors focus:border-brand-400"
                />
                <button
                  onClick={() => setRevealShared((s) => ({ ...s, [i]: !s[i] }))}
                  className="rounded-md p-1.5 text-ink-500 transition-colors hover:bg-ink-800 hover:text-ink-200"
                  title={revealShared[i] ? 'Hide value' : 'Show value'}
                >
                  {revealShared[i] ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
                <button
                  onClick={() => setSharedRows(sharedRows.filter((_, j) => j !== i))}
                  className="rounded-md p-1.5 text-ink-500 transition-colors hover:bg-err-950 hover:text-err-300"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            <div className="flex items-center gap-2 pt-1">
              <button onClick={() => setSharedRows([...sharedRows, { key: '', value: '' }])} className={BTN_SMALL}>
                <Plus size={11} /> Add shared
              </button>
              <button
                onClick={saveShared}
                disabled={saving !== null}
                className={`${BTN_SMALL} ml-auto`}
              >
                <Save size={11} /> {saving === 'shared' ? 'Saving…' : 'Save shared'}
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="rounded-[10px] border border-ink-800 bg-ink-850">
        <button
          onClick={() => setShowResolved((s) => !s)}
          className="flex w-full items-center justify-between px-4 py-3 text-[13px] font-semibold text-ink-100"
        >
          <span className="flex items-center gap-2">
            <RefreshCw size={14} className="text-ok-400" /> Resolved at deploy time
            <span className="rounded-full bg-ink-800 px-1.5 py-0.5 text-[10px] font-medium text-ink-400">
              {resolvedKeys.length}
            </span>
          </span>
          {showResolved ? <ChevronUp size={15} className="text-ink-400" /> : <ChevronDown size={15} className="text-ink-400" />}
        </button>
        {showResolved && (
          <div className="space-y-1.5 border-t border-ink-800 p-4 font-mono text-[11px]">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-ink-500">Values hidden</span>
              <button
                onClick={() => setRevealResolved((s) => !s)}
                className="flex items-center gap-1 rounded-md border border-ink-700 px-2 py-1 text-[10px] text-ink-300 transition-colors hover:bg-ink-800"
              >
                {revealResolved ? <EyeOff size={11} /> : <Eye size={11} />}
                {revealResolved ? 'Hide values' : 'Show values'}
              </button>
            </div>
            {resolvedKeys.map((k) => {
              const err = data.errors?.[k];
              const value = data.resolved[k] || '';
              return (
                <div key={k} className="flex gap-3">
                  <span className="w-2/5 shrink-0 truncate text-brand-300">{k}</span>
                  <span className={`flex-1 break-all ${err ? 'text-warn-300' : 'text-ink-300'}`}>
                    {err || (revealResolved ? value : '•'.repeat(Math.min(Math.max(value.length, 4), 16)))}
                  </span>
                </div>
              );
            })}
            {specialKeys.length > 0 && (
              <div className="mt-3 border-t border-ink-800 pt-2.5">
                <div className="mb-1.5 text-[10px] uppercase tracking-wide text-ink-500">Platform variables</div>
                {specialKeys.map((k) => (
                  <div key={k} className="flex gap-3">
                    <span className="w-2/5 shrink-0 truncate text-ink-400">{k}</span>
                    <span className="flex-1 break-all text-ink-400">{data.specials[k] || '(empty)'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------------------------------- Metrics ---------------------------------- */

interface MetricSample {
  running: boolean;
  cpu: number;
  memUsed: number;
  memLimit: number;
  netRx: number;
  netTx: number;
  ts: number;
}

function MetricsTab({ serviceId, environmentId }: { serviceId: string; environmentId: string }) {
  const [samples, setSamples] = useState<(MetricSample & { netRxRate: number; netTxRate: number })[]>([]);
  const [last, setLast] = useState<(MetricSample & { netRxRate: number; netTxRate: number }) | null>(null);
  const prevRef = useRef<MetricSample | null>(null);

  useEffect(() => {
    let stopped = false;
    setSamples([]);
    setLast(null);
    prevRef.current = null;
    const tick = async () => {
      try {
        const m = await api<MetricSample>(`/services/${serviceId}/metrics?environmentId=${environmentId}`);
        if (stopped) return;
        const prev = prevRef.current;
        const dt = prev ? Math.max(0.1, (m.ts - prev.ts) / 1000) : 0;
        const netRxRate = prev && m.netRx >= prev.netRx ? (m.netRx - prev.netRx) / dt : 0;
        const netTxRate = prev && m.netTx >= prev.netTx ? (m.netTx - prev.netTx) / dt : 0;
        prevRef.current = m;
        const s = { ...m, netRxRate, netTxRate };
        setLast(s);
        setSamples((prevS) => [...prevS.slice(-59), s]);
      } catch {
        /* ignore transient errors */
      }
    };
    void tick();
    const t = setInterval(tick, 2000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [serviceId, environmentId]);

  if (!last) return <div className="p-6 text-[12px] text-ink-400">Collecting metrics…</div>;

  if (!last.running) {
    return (
      <div className="p-4">
        <div className="rounded-[10px] border border-dashed border-ink-700 px-4 py-10 text-center text-[12px] text-ink-400">
          No running container for this service in this environment.
          <br />
          <span className="text-ink-500">Deploy the service to see live CPU, memory and network charts.</span>
        </div>
      </div>
    );
  }

  const points = samples.map((s) => ({ t: s.ts, v: s.cpu }));
  const memPts = samples.map((s) => ({ t: s.ts, v: s.memUsed }));
  const rxPts = samples.map((s) => ({ t: s.ts, v: s.netRxRate }));
  const txPts = samples.map((s) => ({ t: s.ts, v: s.netTxRate }));

  return (
    <div className="space-y-3 p-3 sm:p-4">
      <div className="flex items-center justify-between px-1 text-[11px] text-ink-500">
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-ok-400 status-pulse" /> Live · refreshed every 2s
        </span>
        <span>{samples.length} samples</span>
      </div>
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
        <Sparkline
          label="CPU"
          data={points}
          color="#a78bfa"
          value={`${(last.cpu || 0).toFixed(2)}%`}
          format={(v) => `${v.toFixed(0)}%`}
        />
        <Sparkline
          label="Memory"
          data={memPts}
          color="#72c09c"
          value={formatBytes(last.memUsed)}
          sub={last.memLimit ? `limit ${formatBytes(last.memLimit)}` : undefined}
          format={(v) => formatBytes(v)}
        />
        <Sparkline
          label="Network in"
          data={rxPts}
          color="#5e8eed"
          value={`${formatBytes(last.netRxRate)}/s`}
          sub={`total ${formatBytes(last.netRx)}`}
          format={(v) => `${formatBytes(v)}/s`}
        />
        <Sparkline
          label="Network out"
          data={txPts}
          color="#bf93ec"
          value={`${formatBytes(last.netTxRate)}/s`}
          sub={`total ${formatBytes(last.netTx)}`}
          format={(v) => `${formatBytes(v)}/s`}
        />
      </div>
      <div className="rounded-[10px] border border-ink-800 bg-ink-850 px-3.5 py-2.5 text-[11px] text-ink-500">
        Live samples from the Docker stats API every 2 seconds (last {samples.length} samples kept in this view).
      </div>
    </div>
  );
}

/* ---------------------------------- Settings ---------------------------------- */

function SettingsTab({
  detail,
  envName,
  busy,
  onChanged,
  onDeleted,
  onNotice,
}: {
  detail: ServiceDetail;
  envName: string;
  busy: string | null;
  onChanged: () => Promise<void> | void;
  onDeleted: () => void;
  onNotice: (n: { kind: 'ok' | 'err'; text: string }) => void;
}) {
  const [form, setForm] = useState({
    name: detail.name,
    repoUrl: detail.repo_url || '',
    branch: detail.branch || 'main',
    dockerfilePath: detail.dockerfile_path || '',
    image: detail.image || '',
    startCommand: detail.start_command || '',
    buildCommand: detail.build_command || '',
    port: detail.port ? String(detail.port) : '',
    healthcheckPath: detail.healthcheck_path || '/',
    checkType: detail.check_type || 'http',
    cpuLimit: detail.cpu_limit !== null && detail.cpu_limit !== undefined ? String(detail.cpu_limit) : '',
    memoryLimit: detail.memory_limit ? String(detail.memory_limit) : '',
    publicNetworking: detail.public_networking,
    autoDeploy: detail.auto_deploy,
  });
  const [saving, setSaving] = useState(false);
  const [webhookSecret, setWebhookSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [newHost, setNewHost] = useState('');
  const [volName, setVolName] = useState('data');
  const [volPath, setVolPath] = useState('/data');

  const set = (k: keyof typeof form, v: any) => setForm((f) => ({ ...f, [k]: v }));
  const baseline = useRef(JSON.stringify(form));
  useEffect(() => {
    const initial = {
      name: detail.name,
      repoUrl: detail.repo_url || '',
      branch: detail.branch || 'main',
      dockerfilePath: detail.dockerfile_path || '',
      image: detail.image || '',
      startCommand: detail.start_command || '',
      buildCommand: detail.build_command || '',
      port: detail.port ? String(detail.port) : '',
      healthcheckPath: detail.healthcheck_path || '/',
      checkType: detail.check_type || 'http',
      cpuLimit: detail.cpu_limit !== null && detail.cpu_limit !== undefined ? String(detail.cpu_limit) : '',
      memoryLimit: detail.memory_limit ? String(detail.memory_limit) : '',
      publicNetworking: detail.public_networking,
      autoDeploy: detail.auto_deploy,
    };
    if (JSON.stringify(form) === baseline.current) {
      setForm(initial);
      baseline.current = JSON.stringify(initial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail]);
  const dirty = JSON.stringify(form) !== baseline.current;

  async function save() {
    setSaving(true);
    try {
      await api(`/services/${detail.id}`, {
        method: 'PATCH',
        body: {
          name: form.name,
          repoUrl: detail.source_type === 'repo' ? form.repoUrl : undefined,
          branch: form.branch,
          dockerfilePath: form.dockerfilePath,
          image: detail.source_type === 'image' ? form.image : undefined,
          startCommand: form.startCommand,
          buildCommand: form.buildCommand,
          port: form.port ? Number(form.port) : null,
          healthcheckPath: form.healthcheckPath || '/',
          checkType: form.checkType,
          cpuLimit: form.cpuLimit ? Number(form.cpuLimit) : null,
          memoryLimit: form.memoryLimit ? Number(form.memoryLimit) : null,
          publicNetworking: form.publicNetworking,
          autoDeploy: form.autoDeploy,
          ...(webhookSecret
            ? { webhookSecret }
            : clearSecret
              ? { webhookSecret: null }
              : {}),
        },
      });
      setWebhookSecret('');
      setClearSecret(false);
      baseline.current = JSON.stringify(form);
      await onChanged();
      onNotice({ kind: 'ok', text: 'Settings saved. Redeploy to apply.' });
    } catch (err: any) {
      onNotice({ kind: 'err', text: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function addDomain() {
    if (!newHost.trim()) return;
    try {
      await api(`/services/${detail.id}/domains`, {
        method: 'POST',
        body: { environmentId: detail.environmentId, host: newHost.trim() },
      });
      setNewHost('');
      await onChanged();
      onNotice({ kind: 'ok', text: 'Domain added. Redeploy to apply routing.' });
    } catch (err: any) {
      onNotice({ kind: 'err', text: err.message });
    }
  }

  async function removeDomain(id: string) {
    try {
      await api(`/domains/${id}`, { method: 'DELETE' });
      await onChanged();
    } catch (err: any) {
      onNotice({ kind: 'err', text: err.message });
    }
  }

  async function addVolume() {
    if (!volPath.trim().startsWith('/')) {
      onNotice({ kind: 'err', text: 'Mount path must be absolute (e.g. /data)' });
      return;
    }
    try {
      await api(`/services/${detail.id}/volumes`, {
        method: 'POST',
        body: { environmentId: detail.environmentId, name: volName || 'data', mountPath: volPath },
      });
      await onChanged();
      onNotice({ kind: 'ok', text: 'Volume attached. Redeploy to mount it.' });
    } catch (err: any) {
      onNotice({ kind: 'err', text: err.message });
    }
  }

  async function removeVolume(id: string) {
    if (!confirm('Remove this volume? Its data will be deleted on the next deploy.')) return;
    try {
      await api(`/volumes/${id}`, { method: 'DELETE' });
      await onChanged();
    } catch (err: any) {
      onNotice({ kind: 'err', text: err.message });
    }
  }

  async function deleteService() {
    if (!confirm(`Delete service "${detail.name}"? All containers and volumes will be removed.`)) return;
    try {
      await api(`/services/${detail.id}`, { method: 'DELETE' });
      onDeleted();
    } catch (err: any) {
      onNotice({ kind: 'err', text: err.message });
    }
  }

  const webhookUrl = `${window.location.origin}/api/webhooks/github/${detail.id}`;

  return (
    <div className="space-y-3 p-4">
      <Section title="General">
        <div>
          <label className={LABEL}>Service name</label>
          <input value={form.name} onChange={(e) => set('name', e.target.value)} className={FIELD_MONO} />
          <p className="mt-1.5 text-[11px] text-ink-500">
            Used for internal DNS:{' '}
            <span className="font-mono text-[10px] text-ink-300">{internalHostname(form.name || detail.name)}</span>
          </p>
        </div>
      </Section>

      <Section title={detail.source_type === 'repo' ? 'Source · Git repository' : 'Source · Docker image'}>
        {detail.source_type === 'repo' ? (
          <div className="space-y-3">
            <div>
              <label className={LABEL}>Repository URL</label>
              <input value={form.repoUrl} onChange={(e) => set('repoUrl', e.target.value)} className={FIELD_MONO} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={LABEL}>Branch</label>
                <input value={form.branch} onChange={(e) => set('branch', e.target.value)} className={FIELD_MONO} />
              </div>
              <div>
                <label className={LABEL}>Dockerfile path</label>
                <input
                  value={form.dockerfilePath}
                  onChange={(e) => set('dockerfilePath', e.target.value)}
                  placeholder="auto (Dockerfile or zero-config)"
                  className={`${FIELD_MONO} placeholder-ink-500`}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={LABEL}>Build command (optional)</label>
                <input
                  value={form.buildCommand}
                  onChange={(e) => set('buildCommand', e.target.value)}
                  className={FIELD_MONO}
                />
              </div>
              <div>
                <label className={LABEL}>Start command (optional)</label>
                <input
                  value={form.startCommand}
                  onChange={(e) => set('startCommand', e.target.value)}
                  className={FIELD_MONO}
                />
              </div>
            </div>
          </div>
        ) : (
          <div>
            <label className={LABEL}>Image</label>
            <input value={form.image} onChange={(e) => set('image', e.target.value)} className={FIELD_MONO} />
          </div>
        )}
      </Section>

      <Section title="Build & deploy">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div>
            <label className={LABEL}>Port</label>
            <input
              type="number"
              value={form.port}
              onChange={(e) => set('port', e.target.value)}
              placeholder="auto"
              className={FIELD_MONO}
            />
          </div>
          <div>
            <label className={LABEL}>Healthcheck path</label>
            <input value={form.healthcheckPath} onChange={(e) => set('healthcheckPath', e.target.value)} className={FIELD_MONO} />
          </div>
          <div>
            <label className={LABEL}>Healthcheck type</label>
            <select value={form.checkType} onChange={(e) => set('checkType', e.target.value)} className={FIELD}>
              <option value="http">HTTP</option>
              <option value="tcp">TCP</option>
              <option value="none">None</option>
            </select>
          </div>
          <div>
            <label className={LABEL}>CPU limit (cores)</label>
            <input
              type="number"
              step="0.1"
              min="0.1"
              value={form.cpuLimit}
              onChange={(e) => set('cpuLimit', e.target.value)}
              placeholder="unlimited"
              className={FIELD_MONO}
            />
          </div>
          <div>
            <label className={LABEL}>Memory limit (MB)</label>
            <input
              type="number"
              min="16"
              value={form.memoryLimit}
              onChange={(e) => set('memoryLimit', e.target.value)}
              placeholder="unlimited"
              className={FIELD_MONO}
            />
          </div>
          <div className="col-span-2 flex flex-col justify-end gap-2 pb-1.5 sm:col-span-1">
            <label className="flex items-center gap-2 text-[12px] text-ink-300">
              <input
                type="checkbox"
                checked={form.publicNetworking}
                onChange={(e) => set('publicNetworking', e.target.checked)}
                className="h-3.5 w-3.5 accent-brand-500"
              />
              Public HTTP networking
            </label>
            <label className="flex items-center gap-2 text-[12px] text-ink-300">
              <input
                type="checkbox"
                checked={form.autoDeploy}
                onChange={(e) => set('autoDeploy', e.target.checked)}
                className="h-3.5 w-3.5 accent-brand-500"
              />
              Auto-deploy on push
            </label>
          </div>
        </div>

        <div className="mt-1 rounded-md border border-ink-800 bg-ink-900 px-3.5 py-3 text-[12px]">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium text-ink-100">Networking</span>
            <span className="text-[11px] text-ink-500">environment: {envName}</span>
          </div>
          <div className="space-y-2 font-mono text-[11px]">
            <div className="flex items-center gap-2">
              <span className="w-24 shrink-0 font-sans text-ink-500">Private</span>
              <span className="truncate text-ok-400">{detail.internalUrl}</span>
            </div>
            {detail.domains.map((d) => (
              <div key={d.id} className="flex items-center gap-2">
                <span className="w-24 shrink-0 font-sans text-ink-500">{d.is_generated ? 'Auto domain' : 'Custom'}</span>
                <span className="truncate text-brand-300">
                  {detail.public_networking
                    ? `http://${d.host}${detail.proxyPort && detail.proxyPort !== '80' ? `:${detail.proxyPort}` : ''}`
                    : d.host}
                </span>
                <button
                  onClick={() => removeDomain(d.id)}
                  className="ml-auto rounded p-1 text-ink-500 transition-colors hover:bg-err-950 hover:text-err-300"
                  title="Remove domain"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
            {detail.check_type === 'tcp' && detail.host_port && (
              <div className="flex items-center gap-2">
                <span className="w-24 shrink-0 font-sans text-ink-500">External TCP</span>
                <span className="truncate text-info-300">
                  {detail.host}:{detail.host_port}
                </span>
              </div>
            )}
          </div>
          {detail.public_networking && (
            <div className="mt-2.5 flex items-center gap-2 border-t border-ink-800 pt-2.5">
              <input
                value={newHost}
                onChange={(e) => setNewHost(e.target.value)}
                placeholder="custom.example.com"
                className="h-8 flex-1 rounded-md border border-ink-700 bg-ink-800 px-2 font-mono text-[11px] placeholder-ink-600 transition-colors focus:border-brand-400"
              />
              <button onClick={addDomain} className={BTN_SMALL}>
                <Plus size={11} /> Bind
              </button>
            </div>
          )}
          {detail.source_type === 'repo' && (
            <div className="mt-2.5 flex items-center gap-2 border-t border-ink-800 pt-2.5">
              <span className="shrink-0 text-[11px] text-ink-500">Webhook</span>
              <code className="min-w-0 flex-1 truncate font-mono text-[10px] text-ink-300">{webhookUrl}</code>
              <button
                onClick={() => {
                  void navigator.clipboard?.writeText(webhookUrl);
                  onNotice({ kind: 'ok', text: 'Webhook URL copied.' });
                }}
                className="rounded p-1 text-ink-500 transition-colors hover:text-ink-100"
                title="Copy webhook URL"
              >
                <Copy size={12} />
              </button>
            </div>
          )}
          {detail.source_type === 'repo' && (
            <div className="mt-2.5 border-t border-ink-800 pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-ink-500">
                  Webhook secret{' '}
                  <span className="text-ink-600">
                    (HMAC-SHA256 · {detail.hasWebhookSecret && !clearSecret ? 'configured' : 'not set'})
                  </span>
                </span>
                {detail.hasWebhookSecret && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearSecret((v) => !v);
                      setWebhookSecret('');
                    }}
                    className="text-[11px] text-ink-400 underline-offset-2 transition-colors hover:text-err-300 hover:underline"
                  >
                    {clearSecret ? 'Keep current' : 'Remove secret'}
                  </button>
                )}
              </div>
              {(!detail.hasWebhookSecret || !clearSecret) && (
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
                  placeholder={detail.hasWebhookSecret ? 'Enter a new secret to rotate' : 'Paste the GitHub webhook secret'}
                  className="focus-ring mt-2 h-8 w-full rounded-md border border-ink-700 bg-ink-800 px-2 font-mono text-[11px] text-ink-100 placeholder-ink-600 transition-colors"
                />
              )}
              <p className="mt-1.5 text-[10px] leading-4 text-ink-600">
                Save settings to apply. With a secret set, GitHub signatures are verified on every push.
              </p>
            </div>
          )}
        </div>
      </Section>

      <Section title="Persistent volumes">
        {detail.volumes.length === 0 ? (
          <div className="rounded-md border border-dashed border-ink-700 px-3 py-3 text-[12px] text-ink-500">
            No volumes attached. Mount a Docker volume to keep data across deployments.
          </div>
        ) : (
          <div className="space-y-2">
            {detail.volumes.map((v) => (
              <div key={v.id} className="flex items-center gap-2 rounded-md border border-ink-800 bg-ink-900 px-3 py-2">
                <HardDrive size={13} className="text-ink-400" />
                <span className="font-mono text-[11px] text-ink-100">{v.name}</span>
                <span className="text-ink-500">→</span>
                <span className="font-mono text-[11px] text-brand-300">{v.mount_path}</span>
                <button
                  onClick={() => removeVolume(v.id)}
                  className="ml-auto rounded p-1 text-ink-500 transition-colors hover:bg-err-950 hover:text-err-300"
                  title="Remove volume"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <input
            value={volName}
            onChange={(e) => setVolName(e.target.value)}
            placeholder="name"
            className="h-8 w-28 rounded-md border border-ink-700 bg-ink-800 px-2 font-mono text-[11px] placeholder-ink-600 transition-colors focus:border-brand-400"
          />
          <input
            value={volPath}
            onChange={(e) => setVolPath(e.target.value)}
            placeholder="/data"
            className="h-8 min-w-[100px] flex-1 rounded-md border border-ink-700 bg-ink-800 px-2 font-mono text-[11px] placeholder-ink-600 transition-colors focus:border-brand-400"
          />
          <button onClick={addVolume} className={`${BTN_SMALL} shrink-0`}>
            <Plus size={11} /> Add volume
          </button>
        </div>
      </Section>

      <div className="flex items-center gap-3 pb-2 pt-1">
        <button onClick={save} disabled={saving || !dirty} className={`${BTN_PRIMARY} px-4`}>
          <Save size={13} /> {saving ? 'Saving…' : 'Save settings'}
        </button>
        {dirty && <span className="text-[12px] text-warn-300">Unsaved changes</span>}
      </div>

      <section className="rounded-[10px] border border-err-400/25 bg-err-950/50 p-4">
        <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-err-300">
          <AlertTriangle size={14} /> Danger zone
        </div>
        <p className="mb-3 text-[12px] leading-4 text-ink-400">
          Delete this service, stop its containers and remove its volumes. This cannot be undone.
        </p>
        <button
          onClick={deleteService}
          disabled={busy !== null}
          className="flex h-8 items-center gap-1.5 rounded-md border border-err-400/40 bg-err-950 px-3 text-[12px] font-medium text-err-300 transition-colors hover:bg-err-400/20 disabled:opacity-40"
        >
          <Trash2 size={12} /> Delete service
        </button>
      </section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[10px] border border-ink-800 bg-ink-850 p-4">
      <h3 className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-ink-100">
        <SettingsIcon size={13} className="text-ink-400" /> {title}
      </h3>
      <div className="space-y-3">{children}</div>
    </section>
  );
}
