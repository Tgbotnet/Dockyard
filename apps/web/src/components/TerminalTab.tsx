import { useEffect, useRef, useState } from 'react';
import { RefreshCw, Terminal as TerminalIcon, Trash2 } from 'lucide-react';
import { wsUrl } from '../api';

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
}

export default function TerminalTab({
  serviceId,
  environmentId,
  running,
}: {
  serviceId: string;
  environmentId: string;
  running: boolean;
}) {
  const [state, setState] = useState<'idle' | 'connecting' | 'ready' | 'closed' | 'error'>('idle');
  const [error, setError] = useState('');
  const [output, setOutput] = useState('');
  const [cmd, setCmd] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [connKey, setConnKey] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const outRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (!running) {
      setState('idle');
      return;
    }
    setState('connecting');
    setError('');
    setOutput('');
    const ws = new WebSocket(wsUrl(`/ws/exec/${serviceId}?environmentId=${encodeURIComponent(environmentId)}`));
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'ready') {
          setState('ready');
        } else if (msg.type === 'output' && typeof msg.data === 'string') {
          setOutput((prev) => (prev + stripAnsi(msg.data)).slice(-60_000));
        } else if (msg.type === 'error') {
          setError(msg.message || 'Shell error');
          setState('error');
        } else if (msg.type === 'exit') {
          setState('closed');
        }
      } catch {
        /* ignore */
      }
    };
    ws.onerror = () => {
      setError('Could not open terminal connection');
      setState('error');
    };
    ws.onclose = () => {
      setState((s) => (s === 'ready' || s === 'connecting' ? 'closed' : s));
    };

    return () => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      wsRef.current = null;
    };
  }, [serviceId, environmentId, running, connKey]);

  useEffect(() => {
    if (outRef.current) {
      outRef.current.scrollTop = outRef.current.scrollHeight;
    }
  }, [output]);

  const sendCommand = (text: string) => {
    if (!wsRef.current || wsRef.current.readyState !== 1) return;
    wsRef.current.send(JSON.stringify({ type: 'input', data: text + '\n' }));
    if (text.trim()) {
      setHistory((prev) => [text, ...prev.filter((h) => h !== text)].slice(0, 50));
    }
    setHistIdx(-1);
    setCmd('');
  };

  if (!running) {
    return (
      <div className="ios-panel rounded-[18px] border-dashed !border-white/[0.14] p-8 text-center">
        <TerminalIcon className="mx-auto h-7 w-7 text-ink-500" />
        <p className="mt-2.5 font-display text-[14.5px] font-semibold text-white">No running container</p>
        <p className="mt-1 text-[12px] text-ink-400">
          Deploy this service first to open an interactive shell session.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12px]">
          <span
            className={`h-2 w-2 rounded-full ${
              state === 'ready'
                ? 'bg-ok-400 text-ok-400 status-beacon'
                : state === 'connecting'
                  ? 'bg-warn-400 animate-breathe'
                  : 'bg-err-400'
            }`}
          />
          <span className="font-medium text-ink-200">
            {state === 'ready'
              ? 'Shell connected'
              : state === 'connecting'
                ? 'Connecting…'
                : state === 'closed'
                  ? 'Session closed'
                  : 'Disconnected'}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setOutput('')}
            className="ios-control inline-flex h-8 items-center gap-1.5 rounded-[9px] px-2.5 text-[11px] font-medium text-ink-200"
          >
            <Trash2 className="h-3 w-3" /> Clear
          </button>
          <button
            type="button"
            onClick={() => setConnKey((k) => k + 1)}
            className="ios-control inline-flex h-8 items-center gap-1.5 rounded-[9px] px-2.5 text-[11px] font-medium text-ink-200"
          >
            <RefreshCw className="h-3 w-3" /> Reconnect
          </button>
        </div>
      </div>

      {/* Quick command chips */}
      <div className="flex flex-wrap gap-1.5">
        {['ls -la', 'pwd', 'env | sort', 'ps aux', 'df -h'].map((preset) => (
          <button
            key={preset}
            type="button"
            disabled={state !== 'ready'}
            onClick={() => sendCommand(preset)}
            className="ios-control rounded-full px-2.5 py-1 font-mono text-[10.5px] text-ink-200 disabled:opacity-40"
          >
            {preset}
          </button>
        ))}
      </div>

      {error && (
        <div className="animate-pop-in rounded-[12px] border border-err-400/30 bg-err-950/75 px-3.5 py-2.5 text-[12px] text-err-300">
          {error}
        </div>
      )}

      <div className="ios-panel overflow-hidden rounded-[16px] !bg-[#000000]/96">
        <div className="flex items-center gap-1.5 border-b border-white/[0.07] bg-white/[0.02] px-3 py-2">
          <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
          <span className="ml-2 font-mono text-[10px] text-ink-500">container shell</span>
        </div>
        <pre
          ref={outRef}
          className="ios-scroll h-[340px] overflow-auto whitespace-pre-wrap break-all p-3.5 font-mono text-[11.5px] leading-[1.6] text-ink-200"
        >
          {output || (state === 'connecting' ? 'Starting container shell…\n' : '')}
        </pre>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendCommand(cmd);
          }}
          className="flex items-center gap-2 border-t border-white/[0.08] bg-white/[0.02] px-3 py-2.5"
        >
          <span className="font-mono text-[12.5px] font-semibold text-ok-400">$</span>
          <input
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' && history.length > 0) {
                e.preventDefault();
                const next = Math.min(history.length - 1, histIdx + 1);
                setHistIdx(next);
                setCmd(history[next] || '');
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                const next = Math.max(-1, histIdx - 1);
                setHistIdx(next);
                setCmd(next === -1 ? '' : history[next] || '');
              } else if (e.key === 'c' && e.ctrlKey) {
                wsRef.current?.send(JSON.stringify({ type: 'input', data: '\x03' }));
              }
            }}
            disabled={state !== 'ready'}
            placeholder={state === 'ready' ? 'Type a command and press Enter…' : 'Waiting for shell…'}
            className="no-ring w-full bg-transparent font-mono text-[16px] text-white placeholder-ink-500 disabled:opacity-50 sm:text-[12px]"
          />
          <button
            type="submit"
            disabled={state !== 'ready'}
            className="btn-primary h-7 shrink-0 rounded-[8px] px-3 text-[11px] font-semibold text-ink-950 disabled:opacity-40"
          >
            Run
          </button>
        </form>
      </div>
    </div>
  );
}
