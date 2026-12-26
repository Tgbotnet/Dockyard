import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, Search, Terminal, X } from 'lucide-react';
import { wsUrl } from '../api';

interface LogLine {
  ts: string;
  line: string;
  stream: 'build' | 'stdout' | 'stderr' | 'info' | 'error';
}

interface Props {
  deploymentId: string;
  serviceId: string;
  environmentId: string;
  title: string;
  isActive: boolean;
  onClose: () => void;
}

function levelClass(line: string): string {
  if (/\b(error|ERROR|fatal|FATAL|panic|exception)\b/.test(line)) return 'text-err-300';
  if (/\b(warn|WARN|warning|WARNING)\b/.test(line)) return 'text-warn-300';
  if (/\b(debug|DEBUG|trace)\b/.test(line)) return 'text-ink-400';
  if (/\b(INFO|info|ready|listening|success|Successfully|active)\b/.test(line)) return 'text-ok-400';
  return 'text-ink-200';
}

export default function LogsModal({ deploymentId, serviceId, environmentId, title, isActive, onClose }: Props) {
  const [tab, setTab] = useState<'build' | 'runtime'>('build');
  const [buildLines, setBuildLines] = useState<LogLine[]>([]);
  const [runLines, setRunLines] = useState<LogLine[]>([]);
  const [buildState, setBuildState] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const [runState, setRunState] = useState<'connecting' | 'open' | 'closed'>('closed');
  const [query, setQuery] = useState('');
  const [follow, setFollow] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Build log stream (history + live).
  useEffect(() => {
    let ws: WebSocket | null = null;
    let stopped = false;
    setBuildLines([]);
    setBuildState('connecting');
    // The socket replays stored build logs on connect, then streams live lines.
    ws = new WebSocket(wsUrl(`/ws/build/${deploymentId}`));
    ws.onopen = () => setBuildState('open');
    ws.onclose = () => setBuildState('closed');
    ws.onerror = () => setBuildState('closed');
    ws.onmessage = (ev) => {
      if (stopped) return;
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'log') {
          setBuildLines((prev) => {
            const next = [...prev, { ts: msg.ts, line: msg.line, stream: 'build' as const }];
            return next.length > 3000 ? next.slice(-3000) : next;
          });
        }
      } catch {
        /* ignore */
      }
    };
    return () => {
      stopped = true;
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    };
  }, [deploymentId]);

  // Runtime log stream (docker logs follow).
  useEffect(() => {
    if (tab !== 'runtime') return;
    let ws: WebSocket | null = null;
    const stopped = false;
    setRunLines([]);
    setRunState('connecting');
    ws = new WebSocket(wsUrl(`/ws/logs/${serviceId}?environmentId=${environmentId}&tail=300`));
    ws.onopen = () => setRunState('open');
    ws.onclose = () => setRunState('closed');
    ws.onerror = () => setRunState('closed');
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'log') {
          setRunLines((prev) => {
            const next = [...prev, { ts: msg.ts, line: msg.line, stream: msg.stream }];
            return next.length > 3000 ? next.slice(-3000) : next;
          });
        } else if (msg.type === 'info' || msg.type === 'error') {
          setRunLines((prev) => [
            ...prev,
            {
              ts: new Date().toISOString(),
              line: msg.message,
              stream: msg.type === 'error' ? 'error' : 'info',
            },
          ]);
        }
      } catch {
        /* ignore */
      }
    };
    return () => {
      void stopped;
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    };
  }, [tab, serviceId, environmentId]);

  const lines = tab === 'build' ? buildLines : runLines;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter((l) => l.line.toLowerCase().includes(q));
  }, [lines, query]);

  useEffect(() => {
    if (!follow) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [filtered.length, follow, tab]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const state = tab === 'build' ? buildState : runState;

  return (
    <div
      className="animate-fade-in fixed inset-0 z-40 flex items-center justify-center bg-black/65 p-2 backdrop-blur-[3px] sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-pop-in flex h-[88dvh] w-full max-w-5xl flex-col overflow-hidden rounded-[14px] border border-ink-700 bg-ink-850 shadow-[0_24px_80px_rgba(5,3,12,0.65)] sm:h-[78vh]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-800 px-3 py-3 sm:px-5 sm:py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <Terminal size={16} className="shrink-0 text-brand-300" />
            <div className="min-w-0">
              <div className="truncate text-[15px] font-semibold text-ink-100">{title}</div>
              <div className="truncate font-mono text-[10px] text-ink-500">{deploymentId}</div>
            </div>
          </div>
          <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2">
            <div className="flex rounded-md border border-ink-700 bg-ink-900 p-0.5 text-[11px] sm:text-[12px]">
              <button
                onClick={() => setTab('build')}
                className={`whitespace-nowrap rounded px-2 py-1 transition-colors sm:px-3 ${
                  tab === 'build' ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-100'
                }`}
              >
                Build logs
              </button>
              <button
                onClick={() => setTab('runtime')}
                className={`flex items-center gap-1.5 whitespace-nowrap rounded px-2 py-1 transition-colors sm:px-3 ${
                  tab === 'runtime' ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-100'
                }`}
              >
                Runtime logs
                {!isActive && <span className="text-[10px] opacity-70">(stopped)</span>}
              </button>
            </div>
            <button
              onClick={onClose}
              className="rounded-md p-1.5 text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-ink-800 px-3 py-2.5 sm:gap-3 sm:px-5">
          <div className="flex h-8 flex-1 items-center gap-2 rounded-md border border-ink-700 bg-ink-900 px-2.5">
            <Search size={13} className="text-ink-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search logs…"
              className="no-ring w-full bg-transparent font-mono text-[12px] placeholder-ink-500"
            />
            {query && (
              <span className="shrink-0 text-[10px] text-ink-500">
                {filtered.length}/{lines.length}
              </span>
            )}
          </div>
          <button
            onClick={() => setFollow((f) => !f)}
            className={`flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition-colors ${
              follow
                ? 'border-brand-400/50 bg-brand-50 text-brand-300'
                : 'border-ink-700 text-ink-400 hover:border-ink-600 hover:text-ink-200'
            }`}
            title="Auto-scroll to newest line"
          >
            <ArrowDown size={12} /> Follow
          </button>
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-ink-500">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                state === 'open' ? 'bg-ok-400' : state === 'connecting' ? 'bg-warn-400 status-pulse' : 'bg-ink-500'
              }`}
            />
            {state}
          </span>
        </div>

        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto bg-ink-950 px-3 py-3 font-mono text-[11px] leading-[1.7] sm:px-5 sm:py-3.5 sm:text-[12px]"
        >
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-[12px] text-ink-500">
              {tab === 'build'
                ? buildLines.length === 0 && buildState === 'open'
                  ? 'Build is queued — logs will appear here.'
                  : 'No log lines.'
                : isActive
                  ? 'No runtime logs yet.'
                  : 'Runtime stream is only available while the deployment is active.'}
            </div>
          ) : (
            filtered.map((l, i) => (
              <div key={i} className="flex gap-2 sm:gap-3">
                <span className="shrink-0 select-none text-ink-500">{formatTs(l.ts)}</span>
                <span className={`whitespace-pre-wrap break-all ${levelClass(l.line)}`}>{l.line}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function formatTs(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
