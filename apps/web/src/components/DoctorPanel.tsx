import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FolderSync,
  HardDrive,
  Loader2,
  Network,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { api, formatBytes, timeAgo } from '../api';
import { useToast } from './Toast';

interface DoctorCheck {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'error';
  value: string;
  detail: string;
  suggestion?: string;
}

interface DoctorWarning {
  kind: string;
  severity?: 'warn' | 'critical';
  target?: string;
  serviceId?: string;
  projectId?: string;
  message: string;
  suggestion?: string;
}

interface DoctorDisk {
  path: string;
  totalBytes: number;
  freeBytes: number;
  freePct: number;
  low: boolean;
}

interface DoctorStatus {
  enabled: boolean;
  intervalMs: number;
  diskMinFreePct: number;
  running: boolean;
  score: number;
  grade: 'healthy' | 'warning' | 'critical';
  checks: DoctorCheck[];
  system: {
    host: {
      totalMemBytes: number;
      availableMemBytes: number;
      freeMemPct: number;
      cpus: number;
      loadAvg1m: number;
      uptimeSec: number;
    };
    docker: {
      reachable: boolean;
      latencyMs: number | null;
      serverVersion: string | null;
      storageDriver: string | null;
      containersRunning: number;
      containersTotal: number;
      imagesTotal: number;
      memTotalBytes: number | null;
      error?: string;
    };
    config: {
      activeDeploys: number;
      defaultShmSizeMb: number;
      deployTimeoutMs: number;
      deployHealthTimeoutMs: number;
      autoPruneDocker: boolean;
      diskMinFreePct: number;
    };
  };
  disk: DoctorDisk[];
  warnings: DoctorWarning[];
  lastReport: {
    finishedAt: string;
    trigger: string;
    durationMs: number;
    containersRemoved: number;
    tempDirsRemoved: number;
    reclaimedBytes: number;
  } | null;
  recentRepairs: Array<{
    id: string;
    target_name: string;
    detail: any;
    created_at: string;
  }>;
}

type ActionKey =
  | 'scan'
  | 'prune_junk'
  | 'clean_temps'
  | 'clean_containers'
  | 'repair_networks'
  | 'unstick_deployments';

function trackSpotlight(e: React.PointerEvent<HTMLElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--sx', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--sy', `${e.clientY - rect.top}px`);
}

function ScoreRing({ score, grade }: { score: number; grade: 'healthy' | 'warning' | 'critical' }) {
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference - (clamped / 100) * circumference;
  const stroke =
    grade === 'healthy' ? '#34d399' : grade === 'warning' ? '#fbbf24' : '#f87171';

  return (
    <div className="relative flex h-[100px] w-[100px] shrink-0 items-center justify-center">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-2 rounded-full opacity-25 blur-lg transition-colors duration-500"
        style={{ backgroundColor: stroke }}
      />
      <svg viewBox="0 0 96 96" className="relative h-full w-full -rotate-90">
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.085)"
          strokeWidth="7"
        />
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          stroke={stroke}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{
            filter: `drop-shadow(0 0 6px ${stroke}80)`,
            transition: 'stroke-dashoffset 780ms cubic-bezier(0.16, 1, 0.3, 1), stroke 300ms ease',
          }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-display text-[27px] font-semibold leading-none tracking-[-0.04em] text-white tabular-nums">
          {clamped}
        </span>
        <span className="mt-1 font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-400">
          score
        </span>
      </div>
    </div>
  );
}

export default function DoctorPanel({
  onWarningsCount,
}: {
  onWarningsCount?: (count: number) => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const [status, setStatus] = useState<DoctorStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<ActionKey | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api<DoctorStatus>('/system/doctor');
      setStatus(res);
      onWarningsCount?.(res.warnings.length);
      setError('');
    } catch (e: any) {
      setError(e.message || 'Failed to load Docker Doctor status');
    } finally {
      setLoading(false);
    }
  }, [onWarningsCount]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAction(action: ActionKey, label: string) {
    setBusyAction(action);
    try {
      const res = await api<{ ok: boolean; summary: string }>('/system/doctor/action', {
        method: 'POST',
        body: { action },
      });
      if (res.ok) toast.ok(res.summary || `${label} complete`);
      else toast.info(res.summary || `${label} finished with warnings`);
      await load();
    } catch (e: any) {
      toast.err(e.message || `${label} failed`);
    } finally {
      setBusyAction(null);
    }
  }

  if (loading && !status) {
    return (
      <div className="mt-5 space-y-4">
        <div className="skeleton h-32 rounded-[18px] border border-white/[0.08]" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="skeleton h-20 rounded-[14px] border border-white/[0.08]" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !status) {
    return (
      <div className="mt-5 flex items-center justify-between gap-3 rounded-[14px] border border-err-400/30 bg-err-950 p-4 text-[13px] text-err-300">
        <span>{error}</span>
        <button
          onClick={() => void load()}
          className="rounded-[8px] border border-err-400/35 px-3 py-1.5 text-[12px] hover:bg-err-400/15"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!status) return null;

  const gradeBadge =
    status.grade === 'healthy'
      ? { label: 'Healthy', cls: 'border-ok-400/25 bg-ok-950/70 text-ok-300', dot: 'bg-ok-400 text-ok-400 status-beacon' }
      : status.grade === 'warning'
        ? { label: 'Needs attention', cls: 'border-warn-400/30 bg-warn-950/70 text-warn-300', dot: 'bg-warn-400' }
        : { label: 'Critical', cls: 'border-err-400/35 bg-err-950/70 text-err-300', dot: 'bg-err-400 text-err-400 status-beacon' };

  const worstDisk = status.disk.reduce<DoctorDisk | null>(
    (w, d) => (!w || d.freePct < w.freePct ? d : w),
    null
  );

  const actions: Array<{
    key: ActionKey;
    title: string;
    desc: string;
    icon: any;
    disabled?: boolean;
  }> = [
    {
      key: 'prune_junk',
      title: 'Prune junk & cache',
      desc:
        status.system.config.activeDeploys > 0
          ? `Paused (${status.system.config.activeDeploys} active deploy)`
          : 'Reclaim dangling/unused images & build cache',
      icon: Trash2,
      disabled: status.system.config.activeDeploys > 0,
    },
    {
      key: 'clean_temps',
      title: 'Clean temp dirs',
      desc: 'Remove stale nixpacks, detect & UUID build dirs',
      icon: Sparkles,
    },
    {
      key: 'repair_networks',
      title: 'Repair networks',
      desc: 'Clear dead endpoints & verify ingress bridge',
      icon: Network,
    },
    {
      key: 'unstick_deployments',
      title: 'Unstick deploys',
      desc: 'Release queued/building records past timeout',
      icon: FolderSync,
    },
    {
      key: 'clean_containers',
      title: 'Clean containers',
      desc: 'Remove stale orphans & corrupt RWLayer leftovers',
      icon: Wrench,
    },
  ];

  return (
    <div className="mt-5 space-y-5">
      {/* Hero Health Score Card */}
      <div className="glass flex flex-col justify-between gap-5 rounded-[20px] p-5 sm:flex-row sm:items-center">
        <div className="flex items-center gap-5">
          <ScoreRing score={status.score} grade={status.grade} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-[22px] font-semibold tracking-[-0.03em] text-white">
                Dockyard Doctor
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${gradeBadge.cls}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${gradeBadge.dot}`} />
                {gradeBadge.label}
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-ink-400">
              {status.enabled ? (
                <>
                  Auto-healing active every{' '}
                  <span className="font-mono text-ink-200">{Math.round(status.intervalMs / 1000)}s</span> ·{' '}
                  {status.warnings.length} warning{status.warnings.length === 1 ? '' : 's'} ·{' '}
                  {status.lastReport
                    ? `Last scan ${timeAgo(status.lastReport.finishedAt)} (${status.lastReport.durationMs}ms)`
                    : 'Waiting for first scheduled scan'}
                </>
              ) : (
                'Background watchdog disabled via DOCKER_DOCTOR_ENABLED=false'
              )}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2 font-mono text-[10.5px] text-ink-400">
              <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5">
                /dev/shm {status.system.config.defaultShmSizeMb} MB
              </span>
              <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5">
                timeout {Math.round(status.system.config.deployTimeoutMs / 60000)}m
              </span>
              <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5">
                health {Math.round(status.system.config.deployHealthTimeoutMs / 1000)}s
              </span>
              {status.system.docker.serverVersion && (
                <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5">
                  docker {status.system.docker.serverVersion}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            onClick={() => void load()}
            disabled={busyAction !== null}
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-white/15 bg-white/[0.05] px-3 text-[12px] font-medium text-ink-200 transition hover:bg-white/[0.1] disabled:opacity-45"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            onClick={() => void runAction('scan', 'Full scan')}
            disabled={busyAction !== null}
            className="btn-primary btn-sheen inline-flex h-9 items-center gap-1.5 rounded-[10px] px-4 text-[12.5px] font-semibold text-ink-950 disabled:opacity-45"
          >
            {busyAction === 'scan' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            {busyAction === 'scan' ? 'Scanning…' : 'Run full scan'}
          </button>
        </div>
      </div>

      {/* Host & Engine Vitals */}
      <div className="stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div
          onPointerMove={trackSpotlight}
          className="spotlight-card rounded-[16px] border border-white/[0.09] bg-ink-850/85 p-4"
        >
          <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500">
            <span>Available RAM</span>
            <Cpu className="h-3.5 w-3.5" />
          </div>
          <div className="mt-2 font-display text-[26px] font-semibold leading-none text-white tabular-nums">
            {status.system.host.freeMemPct}%
          </div>
          <div className="mt-1 text-[11px] text-ink-500">
            {formatBytes(status.system.host.availableMemBytes)} / {formatBytes(status.system.host.totalMemBytes)}
          </div>
        </div>

        <div
          onPointerMove={trackSpotlight}
          className="spotlight-card rounded-[16px] border border-white/[0.09] bg-ink-850/85 p-4"
        >
          <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500">
            <span>Disk free</span>
            <HardDrive className="h-3.5 w-3.5" />
          </div>
          <div className="mt-2 font-display text-[26px] font-semibold leading-none text-white tabular-nums">
            {worstDisk ? `${worstDisk.freePct}%` : '—'}
          </div>
          <div className="mt-1 truncate text-[11px] text-ink-500">
            {worstDisk ? `${worstDisk.path} · ${formatBytes(worstDisk.freeBytes)}` : 'Unavailable'}
          </div>
        </div>

        <div
          onPointerMove={trackSpotlight}
          className="spotlight-card rounded-[16px] border border-white/[0.09] bg-ink-850/85 p-4"
        >
          <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500">
            <span>Docker latency</span>
            <Activity className="h-3.5 w-3.5" />
          </div>
          <div className="mt-2 font-display text-[26px] font-semibold leading-none text-white tabular-nums">
            {status.system.docker.reachable ? `${status.system.docker.latencyMs ?? 0}ms` : 'Down'}
          </div>
          <div className="mt-1 text-[11px] text-ink-500">
            {status.system.docker.containersRunning}/{status.system.docker.containersTotal} containers running
          </div>
        </div>

        <div
          onPointerMove={trackSpotlight}
          className="spotlight-card rounded-[16px] border border-white/[0.09] bg-ink-850/85 p-4"
        >
          <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500">
            <span>Active deploys</span>
            <Play className="h-3.5 w-3.5" />
          </div>
          <div className="mt-2 font-display text-[26px] font-semibold leading-none text-white tabular-nums">
            {status.system.config.activeDeploys}
          </div>
          <div className="mt-1 text-[11px] text-ink-500">
            {status.system.config.activeDeploys > 0
              ? 'Cache prune locked for safety'
              : 'Idle · safe to maintain'}
          </div>
        </div>
      </div>

      {/* One-Click Repair Toolkit */}
      <div>
        <div className="mb-2.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-500">
          One-click repairs
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {actions.map((a) => {
            const Icon = a.icon;
            const spinning = busyAction === a.key;
            return (
              <button
                key={a.key}
                type="button"
                disabled={busyAction !== null || a.disabled}
                onClick={() => void runAction(a.key, a.title)}
                onPointerMove={trackSpotlight}
                className="spotlight-card group flex flex-col justify-between rounded-[14px] border border-white/[0.09] bg-ink-850/85 p-3.5 text-left disabled:cursor-not-allowed disabled:opacity-45"
              >
                <div className="flex items-center justify-between">
                  <span className="flex h-8 w-8 items-center justify-center rounded-[9px] border border-white/10 bg-white/[0.05] text-white">
                    {spinning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
                  </span>
                </div>
                <div className="mt-3">
                  <div className="font-display text-[13px] font-semibold text-white">{a.title}</div>
                  <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-ink-500">{a.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Diagnostic Checks */}
      <div className="overflow-hidden rounded-[16px] border border-white/[0.09] bg-ink-850/85 backdrop-blur-xl">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
          <span className="font-display text-[13.5px] font-semibold text-white">Diagnostic checks</span>
          <span className="font-mono text-[10.5px] text-ink-500">
            {status.checks.filter((c) => c.status === 'ok').length}/{status.checks.length} passing
          </span>
        </div>
        <div className="grid grid-cols-1 divide-y divide-white/[0.06] md:grid-cols-2 md:divide-y-0">
          {status.checks.map((ch, idx) => (
            <div
              key={ch.id}
              className={`flex items-start gap-3 px-4 py-3 ${
                idx >= 2 ? 'md:border-t md:border-white/[0.06]' : ''
              } ${idx % 2 === 1 ? 'md:border-l md:border-white/[0.06]' : ''}`}
            >
              {ch.status === 'ok' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok-400" />
              ) : ch.status === 'warn' ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-400" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-err-400" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-medium text-ink-100">{ch.label}</span>
                  <span
                    className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] ${
                      ch.status === 'ok'
                        ? 'bg-ok-950 text-ok-300'
                        : ch.status === 'warn'
                          ? 'bg-warn-950 text-warn-300'
                          : 'bg-err-950 text-err-300'
                    }`}
                  >
                    {ch.value}
                  </span>
                </div>
                <div className="mt-0.5 text-[11.5px] text-ink-500">{ch.detail}</div>
                {ch.suggestion && (
                  <div className="mt-1 text-[11px] text-warn-300/90">→ {ch.suggestion}</div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Active Warnings */}
      {status.warnings.length > 0 && (
        <div className="overflow-hidden rounded-[16px] border border-warn-400/25 bg-warn-950/20">
          <div className="flex items-center justify-between border-b border-warn-400/20 px-4 py-3">
            <span className="flex items-center gap-2 font-display text-[13.5px] font-semibold text-warn-300">
              <AlertTriangle className="h-4 w-4" /> Active warnings ({status.warnings.length})
            </span>
          </div>
          <div className="divide-y divide-warn-400/15">
            {status.warnings.map((w, i) => (
              <div key={`${w.kind}-${i}`} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-white">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        w.severity === 'critical' ? 'bg-err-400' : 'bg-warn-400'
                      }`}
                    />
                    {w.message}
                  </div>
                  {w.suggestion && <div className="mt-1 text-[11.5px] text-ink-400">{w.suggestion}</div>}
                </div>
                {w.projectId && w.serviceId && (
                  <button
                    onClick={() => navigate(`/projects/${w.projectId}?service=${w.serviceId}`)}
                    className="shrink-0 rounded-[8px] border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-white/[0.12]"
                  >
                    Inspect service
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Repair Timeline */}
      <div className="overflow-hidden rounded-[16px] border border-white/[0.09] bg-ink-850/85 backdrop-blur-xl">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
          <span className="font-display text-[13.5px] font-semibold text-white">Recent repairs</span>
          <span className="font-mono text-[10.5px] text-ink-500">{status.recentRepairs.length} events</span>
        </div>
        {status.recentRepairs.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12.5px] text-ink-500">
            No repairs needed yet — Doctor is watching Docker, memory, disk, and deploys automatically.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {status.recentRepairs.slice(0, 12).map((r) => {
              const d = r.detail || {};
              const ok = d.ok !== false;
              return (
                <div key={r.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-[12px]">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-ok-400' : 'bg-err-400'}`} />
                      <span className="font-medium text-ink-100">{r.target_name || 'docker'}</span>
                      <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-ink-400">
                        {d.trigger || d.action || 'auto'}
                      </span>
                      {d.errorKind && (
                        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9.5px] text-ink-300">
                          {d.errorKind}
                        </span>
                      )}
                      {Number(d.reclaimedBytes || 0) > 0 && (
                        <span className="font-mono text-[10px] text-ok-300">
                          +{formatBytes(Number(d.reclaimedBytes))}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[11.5px] text-ink-400">
                      {d.detail || `removed ${d.containersRemoved ?? 0} container(s), ${d.tempDirsRemoved ?? 0} temp dir(s)`}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[10.5px] text-ink-500">
                    {timeAgo(r.created_at)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
