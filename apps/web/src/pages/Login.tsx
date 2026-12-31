import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, Server } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import Logo from '../components/Logo';

export default function Login({ returnTo }: { returnTo?: string }) {
  const { setAuthenticated } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api<{ ok: boolean; user: string; lastLogin: any }>('/auth/login', {
        method: 'POST',
        body: { username, password },
      });
      setAuthenticated({ user: res.user || username, lastLogin: res.lastLogin || null });
      if (returnTo && returnTo !== '/' && returnTo.startsWith('/')) {
        navigate(returnTo, { replace: true });
      }
    } catch (err: any) {
      setError(err.message || 'Login failed');
      setShake((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-enter relative flex h-full items-center justify-center overflow-hidden px-4">
      <div className="relative w-full max-w-[408px]">
        <div className="animate-pop-in mb-7 flex flex-col items-center gap-4">
          <div className="relative flex h-16 w-16 items-center justify-center rounded-[20px] border border-white/15 bg-white/[0.04] shadow-[0_18px_46px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-xl">
            <Logo size={40} />
          </div>
          <div className="text-center">
            <h1 className="font-display text-[28px] font-semibold leading-[1.1] tracking-[-0.03em] text-white">
              Sign in to Dockyard
            </h1>
            <p className="mt-1.5 text-[13.5px] text-ink-400">
              Self-hosted Docker PaaS &amp; orchestration console
            </p>
          </div>
        </div>
        <form
          key={shake}
          onSubmit={submit}
          className={`glass rounded-[20px] p-6 sm:p-7 ${
            shake > 0 && error ? 'animate-shake' : 'animate-pop-in'
          }`}
          style={{ animationDelay: shake > 0 ? undefined : '70ms' }}
        >
          <div>
            <label htmlFor="login-username" className="mb-1.5 block text-[12px] font-medium text-ink-400">
              Admin username
            </label>
            <input
              id="login-username"
              type="text"
              autoFocus
              autoComplete="username"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'login-error' : undefined}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-800 px-3 text-[13px] text-ink-100 placeholder-ink-500 transition-colors duration-150 focus:border-brand-400"
            />
          </div>

          <div className="mt-3.5">
            <label htmlFor="login-password" className="mb-1.5 block text-[12px] font-medium text-ink-400">
              Admin password
            </label>
            <div className="relative">
              <input
                id="login-password"
                type={showPass ? 'text' : 'password'}
                autoComplete="current-password"
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'login-error' : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your admin password"
                className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-800 pl-3 pr-10 text-[13px] text-ink-100 placeholder-ink-500 transition-colors duration-150 focus:border-brand-400"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-[6px] p-1.5 text-ink-500 transition hover:text-ink-200"
              >
                {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {error && (
            <p
              id="login-error"
              role="alert"
              className="animate-pop-in mt-3 rounded-[10px] border border-err-400/30 bg-err-950 px-3 py-2 text-[12px] text-err-300"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || !username || !password}
            className="btn-sheen btn-primary mt-5 flex h-10 w-full items-center justify-center gap-2 rounded-[11px] text-[13px] font-semibold text-ink-950 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {busy && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-ink-950/60 border-t-transparent" />}
            {busy ? 'Signing in…' : 'Sign in'}
          </button>

          <div className="mt-5 flex items-center justify-between border-t border-ink-700/70 pt-3.5 text-[11px] text-ink-500">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3 w-3" /> Encrypted session
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Server className="h-3 w-3" /> Single-host mode
            </span>
          </div>
        </form>
        <p className="animate-fade-in mt-4 text-center text-[11px] text-ink-500" style={{ animationDelay: '180ms' }}>
          Configured via{' '}
          <code className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[10px] text-ink-300">
            ADMIN_USERNAME
          </code>{' '}
          and{' '}
          <code className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[10px] text-ink-300">
            ADMIN_PASSWORD
          </code>{' '}
          in <code className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[10px] text-ink-300">.env</code>
        </p>
      </div>
    </div>
  );
}
