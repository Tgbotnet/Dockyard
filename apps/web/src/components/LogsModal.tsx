import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  Check,
  Copy,
  Download,
  RefreshCw,
  Search,
  Trash2,
  WrapText,
  X,
} from 'lucide-react';
import { wsUrl } from '../api';
import { useToast } from './Toast';

interface LogLine {
  id: number;
  ts: string;
  line: string;
  stream: 'build' | 'stdout' | 'stderr' | 'info' | 'error';
}

const ANSI_COLORS: Record<number, string> = {
  30: '#6e6a85',
  31: '#f67a7e',
  32: '#6fe3ab',
  33: '#f8d27a',
  34: '#7fb2ff',
  35: '#d4d4dc',
  36: '#67e8f9',
  37: '#e2e0ec',
  90: '#8a86a1',
  91: '#f2555a',
  92: '#3dd68c',
  93: '#f5c451',
  94: '#5b9dff',
  95: '#f5f5f7',
  96: '#22d3ee',
  97: '#f7f7f8',
};

function renderAnsi(text: string): React.ReactNode {
  if (!text.includes('\x1b[')) return text;
  const parts = text.split(/(\x1b\[[0-9;]*m)/g);
  let color: string | undefined;
  let bold = false;
  return parts.map((p, i) => {
    const m = p.match(/^\x1b\[([0-9;]*)m$/);
    if (m) {
      const codes = m[1].split(';').map((n) => Number(n || 0));
      for (const c of codes) {
        if (c === 0) {
          color = undefined;
          bold = false;
        } else if (c === 1) {
          bold = true;
        } else if (ANSI_COLORS[c]) {
          color = ANSI_COLORS[c];
        }
      }
      return null;
    }
    if (!p) return null;
    return (
      <span key={i} style={{ color, fontWeight: bold ? 600 : undefined }}>
        {p}
      </span>
    );
  });
}

function detectLevel(line: string, stream: LogLine['stream']): 'error' | 'warn' | 'debug' | 'info' {
  if (stream === 'error') return 'error';
  if (/\b(error|err|exception|fatal|panic|traceback|unhandled|econnrefused)\b/i.test(line)) return 'error';
  if (/\b(warn|warning|deprecated)\b/i.test(line)) return 'warn';
  if (/\b(debug|trace)\b/i.test(line)) return 'debug';
  return 'info';
}

function levelClass(level: ReturnType<typeof detectLevel>, stream: LogLine['stream']): string {
  if (level === 'error') return 'text-err-300';
  if (level === 'warn') return 'text-warn-300';
  if (level === 'debug') return 'text-ink-500';
  if (stream === 'stderr') return 'text-warn-300/90';
  if (stream === 'info') return 'text-info-300';
  return 'text-ink-200';
}

function fmtTs(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(11, 19);
}

export default function LogsModal({
  open,
  onClose,
  serviceId,
  serviceName,
  environmentId,
  deploymentId,
  initialMode = 'build',
}: {
  open: boolean;
  onClose: () => void;
  serviceId: string;
  serviceName: string;
  environmentId: string;
  deploymentId?: string | null;
  initialMode?: 'build' | 'runtime';
}) {
  const toast = useToast();
  const [mode, setMode] = useState<'build' | 'runtime'>(initialMode);
  const [buildLines, setBuildLines] = useState<LogLine[]>([]);
  const [runLines, setRunLines] = useState<LogLine[]>([]);
  const [status, setStatus] = useState<string>('');
  const [connState, setConnState] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const [search, setSearch] = useState('');
  const [levelFilter, setLevelFilter] = useState<'all' | 'error' | 'warn' | 'info'>('all');
  const [streamFilter, setStreamFilter] = useState<'all' | 'stdout' | 'stderr'>('all');
  const [follow, setFollow] = useState(true);
  const [wrap, setWrap] = useState(true);
  const [showTs, setShowTs] = useState(true);
  const [copied, setCopied] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const nextId = useRef(1);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode, open, deploymentId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Build log WebSocket (only active when mode === 'build')
  useEffect(() => {
    if (!open || mode !== 'build' || !deploymentId) return;
    let disposed = false;
    setBuildLines([]);
    setConnState('connecting');
    const ws = new WebSocket(wsUrl(`/ws/build/${deploymentId}`));
    ws.onopen = () => {
      if (!disposed) setConnState('open');
    };
    ws.onmessage = (ev) => {
      if (disposed) return;
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'status') {
          setStatus(msg.status);
          return;
        }
        const id = nextId.current++;
        if (msg.type === 'log') {
          setBuildLines((prev) => [
            ...prev.slice(-3000),
            { id, ts: msg.ts, line: msg.line, stream: 'build' },
          ]);
        } else if (msg.type === 'error') {
          setBuildLines((prev) => [
            ...prev.slice(-3000),
            { id, ts: new Date().toISOString(), line: msg.message, stream: 'error' },
          ]);
        }
      } catch {
        /* ignore */
      }
    };
    ws.onclose = () => {
      if (!disposed) setConnState('closed');
    };
    return () => {
      disposed = true;
      ws.close();
    };
  }, [open, mode, deploymentId, retryKey]);

  // Runtime log WebSocket (only active when mode === 'runtime')
  useEffect(() => {
    if (!open || mode !== 'runtime') return;
    let disposed = false;
    setRunLines([]);
    setConnState('connecting');
    const ws = new WebSocket(
      wsUrl(`/ws/logs/${serviceId}?environmentId=${encodeURIComponent(environmentId)}&tail=400`)
    );
    ws.onopen = () => {
      if (!disposed) setConnState('open');
    };
    ws.onmessage = (ev) => {
      if (disposed) return;
      try {
        const msg = JSON.parse(ev.data);
        const id = nextId.current++;
        if (msg.type === 'log') {
          setRunLines((prev) => [
            ...prev.slice(-3000),
            { id, ts: msg.ts, line: msg.line, stream: msg.stream || 'stdout' },
          ]);
        } else if (msg.type === 'info') {
          setRunLines((prev) => [
            ...prev.slice(-3000),
            { id, ts: new Date().toISOString(), line: msg.message, stream: 'info' },
          ]);
        } else if (msg.type === 'error') {
          setRunLines((prev) => [
            ...prev.slice(-3000),
            { id, ts: new Date().toISOString(), line: msg.message, stream: 'error' },
          ]);
        }
      } catch {
        /* ignore */
      }
    };
    ws.onclose = () => {
      if (!disposed) setConnState('closed');
    };
    return () => {
      disposed = true;
      ws.close();
    };
  }, [open, mode, serviceId, environmentId, retryKey]);

  const lines = mode === 'build' ? buildLines : runLines;
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lines.filter((l) => {
      if (mode === 'runtime' && streamFilter !== 'all' && l.stream !== streamFilter) return false;
      if (levelFilter !== 'all') {
        const lv = detectLevel(l.line, l.stream);
        if (levelFilter === 'error' && lv !== 'error') return false;
        if (levelFilter === 'warn' && lv !== 'warn' && lv !== 'error') return false;
        if (levelFilter === 'info' && lv === 'debug') return false;
      }
      if (q && !l.line.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [lines, search, levelFilter, streamFilter, mode]);

  useEffect(() => {
    if (!follow || !scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [filtered, follow]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (!nearBottom && follow) setFollow(false);
  };

  const copyVisible = async () => {
    const text = filtered.map((l) => `${showTs ? `[${fmtTs(l.ts)}] ` : ''}${l.line}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.err('Clipboard unavailable in this browser context');
    }
  };

  const downloadLogs = () => {
    const url =
      mode === 'build' && deploymentId
        ? `/api/deployments/${deploymentId}/logs?download=1`
        : `/api/services/${serviceId}/logs?environmentId=${encodeURIComponent(environmentId)}&tail=2000`;
    window.open(url, '_blank', 'noopener');
  };

  if (!open) return null;

  return (
    <div
      className="animate-fade-in fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-2 backdrop-blur-sm sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Logs for ${serviceName}`}
        onClick={(e) => e.stopPropagation()}
        className="animate-pop-in flex h-[92dvh] w-full max-w-[1040px] flex-col overflow-hidden rounded-[14px] border border-ink-700 bg-ink-950 shadow-[0_28px_80px_rgba(0,0,0,0.75)] sm:h-[84vh]"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-700 bg-ink-900 px-3.5 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                connState === 'open'
                  ? 'bg-ok-400 animate-breathe'
                  : connState === 'connecting'
                    ? 'bg-warn-400 animate-breathe'
                    : 'bg-ink-500'
              }`}
            />
            <span className="truncate font-display text-[14px] font-semibold text-ink-100">
              {serviceName}
            </span>
            <div className="flex rounded-[8px] border border-ink-700 bg-ink-950 p-0.5 text-[11.5px]">
              <button
                onClick={() => setMode('build')}
                disabled={!deploymentId}
                className={`rounded-[6px] px-2.5 py-1 font-medium transition disabled:opacity-40 ${
                  mode === 'build' ? 'bg-ink-100 text-ink-950 font-semibold' : 'text-ink-400 hover:text-ink-100'
                }`}
              >
                Build
              </button>
              <button
                onClick={() => setMode('runtime')}
                className={`rounded-[6px] px-2.5 py-1 font-medium transition ${
                  mode === 'runtime' ? 'bg-ink-100 text-ink-950 font-semibold' : 'text-ink-400 hover:text-ink-100'
                }`}
              >
                Runtime
              </button>
            </div>
            {mode === 'build' && status && (
              <span className="hidden rounded-full border border-ink-700 bg-ink-850 px-2 py-0.5 font-mono text-[10px] uppercase text-ink-300 sm:inline">
                {status}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setRetryKey((k) => k + 1)}
              title="Reconnect stream"
              aria-label="Reconnect log stream"
              className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-ink-700 bg-ink-850 text-ink-300 transition hover:bg-ink-800 hover:text-ink-100"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => void copyVisible()}
              title="Copy visible logs"
              aria-label="Copy visible logs"
              className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-ink-700 bg-ink-850 text-ink-300 transition hover:bg-ink-800 hover:text-ink-100"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-ok-400" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
            <button
              onClick={downloadLogs}
              title="Download .log file"
              aria-label="Download logs"
              className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-ink-700 bg-ink-850 text-ink-300 transition hover:bg-ink-800 hover:text-ink-100"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={onClose}
              aria-label="Close logs"
              className="flex h-8 w-8 items-center justify-center rounded-[8px] text-ink-400 transition hover:bg-ink-800 hover:text-ink-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filter toolbar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-ink-700/80 bg-ink-900/70 px-3.5 py-2 sm:px-4">
          <div className="relative min-w-[160px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter log lines…"
              className="h-8 w-full rounded-[8px] border border-ink-700 bg-ink-950 pl-8 pr-2.5 text-[12px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
            />
          </div>
          <div className="flex rounded-[8px] border border-ink-700 bg-ink-950 p-0.5 text-[11px]">
            {(['all', 'error', 'warn', 'info'] as const).map((lv) => (
              <button
                key={lv}
                onClick={() => setLevelFilter(lv)}
                className={`rounded-[6px] px-2 py-1 font-medium capitalize transition ${
                  levelFilter === lv
                    ? lv === 'error'
                      ? 'bg-err-950 text-err-300'
                      : lv === 'warn'
                        ? 'bg-warn-950 text-warn-300'
                        : 'bg-ink-750 text-ink-100'
                    : 'text-ink-500 hover:text-ink-200'
                }`}
              >
                {lv}
              </button>
            ))}
          </div>
          {mode === 'runtime' && (
            <select
              value={streamFilter}
              onChange={(e) => setStreamFilter(e.target.value as any)}
              className="h-8 rounded-[8px] border border-ink-700 bg-ink-950 px-2 text-[11px] text-ink-300"
            >
              <option value="all">stdout + stderr</option>
              <option value="stdout">stdout only</option>
              <option value="stderr">stderr only</option>
            </select>
          )}
          <button
            onClick={() => setWrap((w) => !w)}
            title="Toggle word wrap"
            className={`inline-flex h-8 items-center gap-1 rounded-[8px] border px-2 text-[11px] transition ${
              wrap
                ? 'border-brand-400/40 bg-brand-50 text-brand-300'
                : 'border-ink-700 bg-ink-950 text-ink-400 hover:text-ink-100'
            }`}
          >
            <WrapText className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setShowTs((t) => !t)}
            className={`h-8 rounded-[8px] border px-2 font-mono text-[10.5px] transition ${
              showTs
                ? 'border-brand-400/40 bg-brand-50 text-brand-300'
                : 'border-ink-700 bg-ink-950 text-ink-400 hover:text-ink-100'
            }`}
          >
            TS
          </button>
          <button
            onClick={() => (mode === 'build' ? setBuildLines([]) : setRunLines([]))}
            title="Clear buffer"
            aria-label="Clear log buffer"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-ink-700 bg-ink-950 text-ink-400 transition hover:text-ink-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Log viewport */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="relative flex-1 overflow-auto bg-[#060608] p-3 font-mono text-[11.5px] leading-[1.6] sm:p-4"
        >
          {filtered.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[12.5px] text-ink-500">
              {connState === 'connecting'
                ? 'Connecting to log stream…'
                : search || levelFilter !== 'all'
                  ? 'No log lines match the current filters.'
                  : mode === 'build'
                    ? 'No build logs recorded for this deployment.'
                    : 'No runtime log lines yet.'}
            </div>
          ) : (
            filtered.map((l) => {
              const lv = detectLevel(l.line, l.stream);
              return (
                <div
                  key={l.id}
                  className={`flex gap-2.5 rounded px-1 hover:bg-ink-900/70 ${
                    wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                  }`}
                >
                  {showTs && (
                    <span className="shrink-0 select-none text-ink-600 tabular-nums">
                      {fmtTs(l.ts)}
                    </span>
                  )}
                  <span className={levelClass(lv, l.stream)}>{renderAnsi(l.line)}</span>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-ink-700 bg-ink-900 px-3.5 py-2 text-[11px] text-ink-500 sm:px-4">
          <span>
            {filtered.length} / {lines.length} lines ·{' '}
            <span className={connState === 'open' ? 'text-ok-400' : 'text-ink-400'}>
              {connState === 'open' ? 'live' : connState}
            </span>
          </span>
          <button
            onClick={() => {
              setFollow(true);
              if (scrollRef.current) {
                scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
              }
            }}
            className={`inline-flex items-center gap-1 rounded-[7px] px-2 py-1 font-medium transition ${
              follow
                ? 'bg-ok-950 text-ok-300'
                : 'border border-ink-700 bg-ink-850 text-ink-200 hover:bg-ink-800'
            }`}
          >
            <ArrowDown className="h-3 w-3" /> {follow ? 'Following live' : 'Jump to bottom'}
          </button>
        </div>
      </div>
    </div>
  );
}
