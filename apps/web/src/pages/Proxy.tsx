import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { api, formatBytes, timeAgo } from '../api';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import Sidebar, { MobileTopBar } from '../components/Sidebar';
import { useToast } from '../components/Toast';

interface ProxyStats {
  proxiedRequests: number;
  directRequests: number;
  proxiedBytes: number;
  directBytes: number;
  blockedClients: number;
  errors: number;
}

interface ProxyConfig {
  enabled: boolean;
  running: boolean;
  configured: boolean;
  hasPassword: boolean;
  upstream: string | null;
  listenHost: string;
  listenPort: number;
  proxyHosts: string[];
  directHosts: string[];
  defaultTelegramCidrs: string[];
  injectContainers: boolean;
  source: 'ui' | 'env' | 'default';
  updatedAt: string | null;
  stats: ProxyStats;
}

interface RouteTestResult {
  host: string;
  proxyActive: boolean;
  useProxy: boolean;
  matchedRule: boolean;
  reason: string;
  upstream: string | null;
}

const REASON_LABELS: Record<string, string> = {
  private: 'Private / internal address (always direct)',
  'direct-rule': 'Matched Always Direct override',
  'host-rule': 'Matched blocked website rule',
  'ip-rule': 'Matched blocked IP / CIDR rule',
  'dns-ip-rule': 'Domain resolves to a blocked IP / CIDR',
  'default-direct': 'Not in blocked list (uses normal network)',
};

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition ${
        checked
          ? 'border-white/80 bg-white'
          : 'border-white/15 bg-ink-800 hover:border-white/30'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 rounded-full transition-transform ${
          checked ? 'translate-x-6 bg-ink-950' : 'translate-x-1 bg-ink-400'
        }`}
      />
    </button>
  );
}

export default function ProxyPage() {
  const toast = useToast();
  const [data, setData] = useState<ProxyConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Editable form state
  const [enabled, setEnabled] = useState(false);
  const [upstreamInput, setUpstreamInput] = useState('');
  const [clearUpstream, setClearUpstream] = useState(false);
  const [showUpstream, setShowUpstream] = useState(false);
  const [injectContainers, setInjectContainers] = useState(true);
  const [proxyHosts, setProxyHosts] = useState<string[]>([]);
  const [directHosts, setDirectHosts] = useState<string[]>([]);
  const [newProxyHost, setNewProxyHost] = useState('');
  const [newDirectHost, setNewDirectHost] = useState('');
  const [dirty, setDirty] = useState(false);

  // Route tester
  const [testInput, setTestInput] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<RouteTestResult | null>(null);

  const hydrate = (cfg: ProxyConfig) => {
    setEnabled(cfg.enabled);
    setInjectContainers(cfg.injectContainers);
    setProxyHosts(cfg.proxyHosts);
    setDirectHosts(cfg.directHosts);
    setUpstreamInput('');
    setClearUpstream(false);
    setDirty(false);
  };

  const load = useCallback(
    async (syncForm = false) => {
      try {
        const res = await api<ProxyConfig>('/proxy/status');
        setData(res);
        if (syncForm) hydrate(res);
      } catch (e: any) {
        if (syncForm) toast.err(e?.message || 'Failed to load proxy settings');
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  useVisibilityPolling(() => load(false), 6000, true);

  const addHost = (kind: 'proxy' | 'direct', raw?: string) => {
    const source = raw ?? (kind === 'proxy' ? newProxyHost : newDirectHost);
    const items = source
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (items.length === 0) return;

    if (kind === 'proxy') {
      setProxyHosts((prev) => {
        const seen = new Set(prev.map((x) => x.toLowerCase()));
        const next = [...prev];
        for (const item of items) {
          if (!seen.has(item.toLowerCase())) {
            seen.add(item.toLowerCase());
            next.push(item);
          }
        }
        return next;
      });
      if (raw === undefined) setNewProxyHost('');
    } else {
      setDirectHosts((prev) => {
        const seen = new Set(prev.map((x) => x.toLowerCase()));
        const next = [...prev];
        for (const item of items) {
          if (!seen.has(item.toLowerCase())) {
            seen.add(item.toLowerCase());
            next.push(item);
          }
        }
        return next;
      });
      if (raw === undefined) setNewDirectHost('');
    }
    setDirty(true);
  };

  const removeHost = (kind: 'proxy' | 'direct', value: string) => {
    if (kind === 'proxy') setProxyHosts((prev) => prev.filter((x) => x !== value));
    else setDirectHosts((prev) => prev.filter((x) => x !== value));
    setDirty(true);
  };

  const addTelegramDefaults = () => {
    const defaults = data?.defaultTelegramCidrs || [];
    if (defaults.length === 0) return;
    addHost('proxy', defaults.join(','));
    toast.ok(`Added ${defaults.length} Telegram DC MTProto CIDRs`);
  };

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, any> = {
        enabled,
        injectContainers,
        proxyHosts,
        directHosts,
      };
      if (clearUpstream) {
        payload.clearUpstream = true;
      } else if (upstreamInput.trim()) {
        payload.upstreamUrl = upstreamInput.trim();
      }
      const res = await api<ProxyConfig>('/proxy/settings', {
        method: 'PUT',
        body: payload,
      });
      setData(res);
      hydrate(res);
      toast.ok(
        res.enabled
          ? 'Proxy settings saved & applied live'
          : 'Proxy settings saved (selective proxy paused)'
      );
    } catch (err: any) {
      toast.err(err?.message || 'Failed to save proxy settings');
    } finally {
      setSaving(false);
    }
  };

  const resetCounters = async () => {
    try {
      const res = await api<{ stats: ProxyStats }>('/proxy/stats/reset', {
        method: 'POST',
        body: {},
      });
      setData((prev) => (prev ? { ...prev, stats: res.stats } : prev));
      toast.ok('Proxy counters reset');
    } catch (err: any) {
      toast.err(err?.message || 'Failed to reset counters');
    }
  };

  const runTest = async (e: FormEvent) => {
    e.preventDefault();
    const target = testInput.trim();
    if (!target) return;
    setTesting(true);
    try {
      const res = await api<RouteTestResult>('/proxy/test', {
        method: 'POST',
        body: { host: target },
      });
      setTestResult(res);
    } catch (err: any) {
      toast.err(err?.message || 'Route test failed');
    } finally {
      setTesting(false);
    }
  };

  const stats = data?.stats || {
    proxiedRequests: 0,
    directRequests: 0,
    proxiedBytes: 0,
    directBytes: 0,
    blockedClients: 0,
    errors: 0,
  };
  const totalBytes = stats.proxiedBytes + stats.directBytes;
  const savedPct = totalBytes > 0 ? Math.round((stats.directBytes / totalBytes) * 100) : null;

  return (
    <div className="flex h-full text-ink-100">
      <Sidebar />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <MobileTopBar title="Network Proxy" />

        <div className="page-enter relative flex-1 overflow-y-auto px-4 pb-28 pt-5 sm:px-8 sm:py-8 md:pb-8">
          <div className="mx-auto max-w-[1040px]">
            {/* Header */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-[28px] font-semibold tracking-[-0.025em] text-ink-100 sm:text-[32px]">
                  Network Proxy
                </h1>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-ink-400">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      data?.enabled && data?.running
                        ? 'bg-ok-400'
                        : data?.configured
                          ? 'bg-warn-400'
                          : 'bg-ink-500'
                    }`}
                  />
                  <span>
                    {data?.enabled && data?.running
                      ? `Active on dockyard-proxy:${data.listenPort}`
                      : data?.configured
                        ? 'Paused (all traffic goes direct)'
                        : 'Not configured (all traffic goes direct)'}
                  </span>
                  {data?.updatedAt ? `· Saved ${timeAgo(data.updatedAt)}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void load(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-ink-700 bg-ink-850 px-3 text-[12px] text-ink-200 hover:bg-ink-800"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Refresh
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void save()}
                  className="btn-primary btn-sheen inline-flex h-9 items-center gap-1.5 rounded-[10px] px-4 text-[12.5px] font-semibold text-ink-950 disabled:opacity-45"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Saving…' : dirty ? 'Save & apply' : 'Save'}
                </button>
              </div>
            </div>

            {/* Traffic KPIs */}
            <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="stat-card rounded-[13px] border border-ink-700 bg-ink-850/90 px-4 py-3.5">
                <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-warn-400" />
                  Proxied traffic
                </div>
                <div className="mt-1.5 font-display text-[24px] font-semibold leading-none tracking-[-0.025em] text-ink-100 tabular-nums">
                  {formatBytes(stats.proxiedBytes)}
                </div>
                <div className="mt-1 text-[11px] text-ink-500 tabular-nums">
                  {stats.proxiedRequests} request{stats.proxiedRequests === 1 ? '' : 's'}
                </div>
              </div>

              <div className="stat-card rounded-[13px] border border-ink-700 bg-ink-850/90 px-4 py-3.5">
                <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-ok-400" />
                  Direct traffic
                </div>
                <div className="mt-1.5 font-display text-[24px] font-semibold leading-none tracking-[-0.025em] text-ink-100 tabular-nums">
                  {formatBytes(stats.directBytes)}
                </div>
                <div className="mt-1 text-[11px] text-ink-500 tabular-nums">
                  {stats.directRequests} request{stats.directRequests === 1 ? '' : 's'}
                </div>
              </div>

              <div className="stat-card rounded-[13px] border border-ink-700 bg-ink-850/90 px-4 py-3.5">
                <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-info-400" />
                  Bandwidth saved
                </div>
                <div className="mt-1.5 font-display text-[24px] font-semibold leading-none tracking-[-0.025em] text-ink-100 tabular-nums">
                  {savedPct === null ? '—' : `${savedPct}%`}
                </div>
                <div className="mt-1 text-[11px] text-ink-500">Bypassed paid proxy</div>
              </div>

              <div className="stat-card flex flex-col justify-between rounded-[13px] border border-ink-700 bg-ink-850/90 px-4 py-3.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        stats.errors > 0 ? 'bg-err-400' : 'bg-ink-600'
                      }`}
                    />
                    Errors
                  </span>
                  <button
                    type="button"
                    onClick={() => void resetCounters()}
                    title="Reset counters"
                    className="rounded-[6px] p-1 text-ink-500 hover:bg-ink-800 hover:text-ink-200"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                </div>
                <div className="mt-1.5 font-display text-[24px] font-semibold leading-none tracking-[-0.025em] text-ink-100 tabular-nums">
                  {stats.errors}
                </div>
                <div className="mt-1 text-[11px] text-ink-500 tabular-nums">
                  {stats.blockedClients} blocked external client{stats.blockedClients === 1 ? '' : 's'}
                </div>
              </div>
            </div>

            {loading ? (
              <div className="mt-6 space-y-4">
                <div className="skeleton h-[180px] rounded-[14px] border border-ink-700" />
                <div className="skeleton h-[220px] rounded-[14px] border border-ink-700" />
              </div>
            ) : (
              <form onSubmit={save} className="mt-6 space-y-5">
                {/* Upstream HTTP Proxy */}
                <section className="rounded-[14px] border border-ink-700 bg-ink-850/90 p-5 backdrop-blur-xl">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-white/10 bg-white/[0.06] text-ink-100">
                        <Shield className="h-4.5 w-4.5" />
                      </span>
                      <div>
                        <h2 className="text-[15px] font-semibold text-ink-100">
                          Upstream HTTP proxy
                        </h2>
                        <p className="mt-0.5 text-[12px] text-ink-400">
                          Encrypted in PostgreSQL and applied live. No <code className="font-mono text-ink-300">.env</code> edits or container restarts required.
                        </p>
                      </div>
                    </div>
                    <Toggle
                      checked={enabled}
                      onChange={(next) => {
                        setEnabled(next);
                        setDirty(true);
                      }}
                      label="Enable selective proxy"
                    />
                  </div>

                  <div className="mt-4">
                    <label className="mb-1.5 block text-[11.5px] font-medium text-ink-300">
                      Proxy URL <span className="text-ink-500">(http:// or https://, optional user:pass)</span>
                    </label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <div className="relative flex-1">
                        <input
                          type={showUpstream ? 'text' : 'password'}
                          value={upstreamInput}
                          disabled={clearUpstream}
                          onChange={(e) => {
                            setUpstreamInput(e.target.value);
                            setDirty(true);
                          }}
                          placeholder={
                            clearUpstream
                              ? 'Proxy URL will be cleared on save'
                              : data?.upstream
                                ? `Saved: ${data.upstream} (leave blank to keep)`
                                : 'http://user:pass@proxy-host:8080'
                          }
                          className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-900 pl-3 pr-10 font-mono text-[12.5px] text-ink-100 placeholder-ink-500 focus:border-white/45 disabled:opacity-50"
                        />
                        <button
                          type="button"
                          onClick={() => setShowUpstream((v) => !v)}
                          aria-label={showUpstream ? 'Hide proxy URL' : 'Show proxy URL'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-500 hover:text-ink-200"
                        >
                          {showUpstream ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                      {(data?.configured || upstreamInput) && (
                        <button
                          type="button"
                          onClick={() => {
                            if (clearUpstream) {
                              setClearUpstream(false);
                            } else {
                              setClearUpstream(true);
                              setUpstreamInput('');
                              setEnabled(false);
                              setDirty(true);
                            }
                          }}
                          className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-ink-700 bg-ink-800 px-3 text-[12px] text-ink-300 hover:border-err-400/40 hover:text-err-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {clearUpstream ? 'Undo clear' : 'Clear'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-3 rounded-[10px] border border-ink-700/70 bg-ink-900/60 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium text-ink-200">
                        Auto-inject into deployed containers
                      </div>
                      <div className="text-[11px] text-ink-500">
                        Sets <code className="font-mono text-ink-400">HTTP_PROXY</code>, <code className="font-mono text-ink-400">HTTPS_PROXY</code>, <code className="font-mono text-ink-400">NO_PROXY</code>, and <code className="font-mono text-ink-400">SELECTIVE_PROXY_URL</code> on new deploys. Never overrides variables you set on a service.
                      </div>
                    </div>
                    <Toggle
                      checked={injectContainers}
                      onChange={(next) => {
                        setInjectContainers(next);
                        setDirty(true);
                      }}
                      label="Auto-inject into deployed containers"
                    />
                  </div>
                </section>

                {/* Blocked websites / CIDRs (USE PROXY) */}
                <section className="rounded-[14px] border border-ink-700 bg-ink-850/90 p-5 backdrop-blur-xl">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-warn-400/20 bg-warn-950/60 text-warn-300">
                        <Globe className="h-4.5 w-4.5" />
                      </span>
                      <div>
                        <h2 className="text-[15px] font-semibold text-ink-100">
                          Blocked websites &amp; IPs{' '}
                          <span className="ml-1 rounded-full border border-ink-700 bg-ink-800 px-2 py-0.5 font-mono text-[10px] text-ink-400">
                            {proxyHosts.length}
                          </span>
                        </h2>
                        <p className="mt-0.5 text-[12px] text-ink-400">
                          ONLY traffic matching these domains or IP/CIDR ranges goes through your HTTP proxy. Everything else uses the normal network.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <input
                      value={newProxyHost}
                      onChange={(e) => setNewProxyHost(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addHost('proxy');
                        }
                      }}
                      placeholder="Add website or CIDR (e.g. example.com, .telegram.org, 149.154.160.0/20)"
                      className="h-10 flex-1 rounded-[10px] border border-ink-700 bg-ink-900 px-3 font-mono text-[12.5px] text-ink-100 placeholder-ink-500 focus:border-white/45"
                    />
                    <button
                      type="button"
                      onClick={() => addHost('proxy')}
                      className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-white/15 bg-white/[0.08] px-4 text-[12.5px] font-medium text-ink-100 hover:bg-white/[0.14]"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add
                    </button>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={addTelegramDefaults}
                      className="rounded-full border border-ink-700 bg-ink-900 px-2.5 py-1 text-[11px] text-ink-300 hover:border-white/30 hover:text-white"
                    >
                      + Telegram DC MTProto CIDRs
                    </button>
                    {['.telegram.org', 'api.telegram.org', '.t.me'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => addHost('proxy', preset)}
                        className="rounded-full border border-ink-700 bg-ink-900 px-2.5 py-1 font-mono text-[10.5px] text-ink-300 hover:border-white/30 hover:text-white"
                      >
                        + {preset}
                      </button>
                    ))}
                    {proxyHosts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setProxyHosts([]);
                          setDirty(true);
                        }}
                        className="rounded-full px-2.5 py-1 text-[11px] text-ink-500 hover:text-err-300"
                      >
                        Clear all
                      </button>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    {proxyHosts.length === 0 ? (
                      <p className="w-full rounded-[10px] border border-dashed border-ink-700 bg-ink-900/40 px-4 py-5 text-center text-[12px] text-ink-500">
                        No blocked websites or IPs added — all traffic currently uses your normal direct network.
                      </p>
                    ) : (
                      proxyHosts.map((host) => (
                        <span
                          key={host}
                          className="inline-flex items-center gap-1.5 rounded-full border border-warn-400/25 bg-warn-950/40 px-3 py-1 font-mono text-[11.5px] text-warn-200"
                        >
                          {host}
                          <button
                            type="button"
                            aria-label={`Remove ${host}`}
                            onClick={() => removeHost('proxy', host)}
                            className="rounded-full p-0.5 text-warn-300/70 hover:bg-white/10 hover:text-white"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                </section>

                {/* Always Direct Overrides */}
                <section className="rounded-[14px] border border-ink-700 bg-ink-850/90 p-5 backdrop-blur-xl">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-ok-400/20 bg-ok-950/60 text-ok-300">
                      <Zap className="h-4.5 w-4.5" />
                    </span>
                    <div>
                      <h2 className="text-[15px] font-semibold text-ink-100">
                        Always direct overrides{' '}
                        <span className="ml-1 rounded-full border border-ink-700 bg-ink-800 px-2 py-0.5 font-mono text-[10px] text-ink-400">
                          {directHosts.length}
                        </span>
                      </h2>
                      <p className="mt-0.5 text-[12px] text-ink-400">
                        Optional bypass list that overrides IP/CIDR matches. Useful for keeping <code className="font-mono text-ink-300">api.telegram.org</code> (BotFather HTTP API) direct while Telegram DC MTProto IPs use your proxy.
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <input
                      value={newDirectHost}
                      onChange={(e) => setNewDirectHost(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addHost('direct');
                        }
                      }}
                      placeholder="Add always-direct website (e.g. api.telegram.org)"
                      className="h-10 flex-1 rounded-[10px] border border-ink-700 bg-ink-900 px-3 font-mono text-[12.5px] text-ink-100 placeholder-ink-500 focus:border-white/45"
                    />
                    <button
                      type="button"
                      onClick={() => addHost('direct')}
                      className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-white/15 bg-white/[0.08] px-4 text-[12.5px] font-medium text-ink-100 hover:bg-white/[0.14]"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add
                    </button>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => addHost('direct', 'api.telegram.org')}
                      className="rounded-full border border-ink-700 bg-ink-900 px-2.5 py-1 font-mono text-[10.5px] text-ink-300 hover:border-white/30 hover:text-white"
                    >
                      + api.telegram.org
                    </button>
                  </div>

                  {directHosts.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {directHosts.map((host) => (
                        <span
                          key={host}
                          className="inline-flex items-center gap-1.5 rounded-full border border-ok-400/25 bg-ok-950/40 px-3 py-1 font-mono text-[11.5px] text-ok-200"
                        >
                          {host}
                          <button
                            type="button"
                            aria-label={`Remove ${host}`}
                            onClick={() => removeHost('direct', host)}
                            className="rounded-full p-0.5 text-ok-300/70 hover:bg-white/10 hover:text-white"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </section>

                {/* Save footer bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[13px] border border-ink-700 bg-ink-900/70 px-4 py-3">
                  <span className="text-[12px] text-ink-400">
                    {dirty
                      ? 'You have unsaved changes. Click Save & apply to update live routing.'
                      : 'Changes apply immediately to live traffic through the selective proxy.'}
                  </span>
                  <button
                    type="submit"
                    disabled={saving}
                    className="btn-primary btn-sheen inline-flex h-9 items-center gap-1.5 rounded-[10px] px-4 text-[12.5px] font-semibold text-ink-950 disabled:opacity-45"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {saving ? 'Saving…' : 'Save & apply'}
                  </button>
                </div>
              </form>
            )}

            {/* Route Tester */}
            <section className="mt-5 rounded-[14px] border border-ink-700 bg-ink-850/90 p-5 backdrop-blur-xl">
              <h2 className="text-[15px] font-semibold text-ink-100">Test route</h2>
              <p className="mt-0.5 text-[12px] text-ink-400">
                Check whether a domain, URL, or IP will use your HTTP proxy or normal direct connection based on the currently saved rules.
              </p>
              <form onSubmit={runTest} className="mt-3.5 flex flex-col gap-2 sm:flex-row">
                <input
                  value={testInput}
                  onChange={(e) => setTestInput(e.target.value)}
                  placeholder="e.g. 149.154.167.50, api.telegram.org, github.com"
                  className="h-10 flex-1 rounded-[10px] border border-ink-700 bg-ink-900 px-3 font-mono text-[12.5px] text-ink-100 placeholder-ink-500 focus:border-white/45"
                />
                <button
                  type="submit"
                  disabled={testing || !testInput.trim()}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-white/15 bg-white/[0.08] px-4 text-[12.5px] font-medium text-ink-100 hover:bg-white/[0.14] disabled:opacity-45"
                >
                  {testing ? 'Checking…' : 'Test'}
                </button>
              </form>

              {testResult && (
                <div
                  className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border px-3.5 py-2.5 text-[12.5px] ${
                    testResult.useProxy
                      ? 'border-warn-400/30 bg-warn-950/35 text-warn-200'
                      : 'border-ok-400/30 bg-ok-950/35 text-ok-200'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span className="font-mono font-medium">{testResult.host}</span>
                    <span className="text-ink-300">→</span>
                    <span className="font-semibold">
                      {testResult.useProxy ? 'Via HTTP Proxy' : 'Direct (Normal Network)'}
                    </span>
                  </div>
                  <span className="text-[11.5px] text-ink-300">
                    {!testResult.proxyActive && testResult.matchedRule
                      ? 'Rule matched, but selective proxy is currently paused'
                      : REASON_LABELS[testResult.reason] || testResult.reason}
                  </span>
                </div>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
