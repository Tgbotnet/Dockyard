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
    <div className="page-enter relative flex h-full items-center justify-center overflow-hidden px-4 pb-safe pt-safe">
      <div className="relative w-full max-w-[414px]">
        <div className="animate-pop-in mb-7 flex flex-col items-center gap-4">
          <div className="relative flex h-[72px] w-[72px] items-center justify-center rounded-[22px] border border-white/18 bg-white/[0.045] shadow-[0_22px_54px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.26)] backdrop-blur-2xl">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -inset-3 rounded-[28px] bg-white/[0.03] blur-xl"
            />
            <Logo size={42} className="relative" />
          </div>
          <div className="text-center">
            <h1 className="font-display text-[30px] font-semibold leading-[1.08] tracking-[-0.035em] text-white">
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
          className={`ios-sheet rounded-[24px] p-6 sm:p-7 ${
            shake > 0 && error ? 'animate-shake' : 'animate-pop-in'
          }`}
          style={{ animationDelay: shake > 0 ? undefined : '70ms' }}
        >
          <div>
            <label htmlFor="login-username" className="mb-1.5 block text-[12px] font-medium text-ink-300">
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
              className="ios-input h-11 w-full rounded-[12px] px-3.5 text-[13.5px]"
            />
          </div>

          <div className="mt-4">
            <label htmlFor="login-password" className="mb-1.5 block text-[12px] font-medium text-ink-300">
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
                className="ios-input h-11 w-full rounded-[12px] pl-3.5 pr-11 text-[13.5px]"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Hide password' : 'Show password'}
                className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-ink-400 transition hover:bg-white/[0.08] hover:text-white"
              >
                {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <p
              id="login-error"
              role="alert"
              className="animate-pop-in mt-3.5 rounded-[12px] border border-err-400/30 bg-err-950/80 px-3.5 py-2.5 text-[12.5px] text-err-300"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || !username || !password}
            className="btn-sheen btn-primary mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-[13px] text-[13.5px] font-semibold text-ink-950 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {busy && (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-ink-950/60 border-t-transparent" />
            )}
            {busy ? 'Signing in…' : 'Sign in'}
          </button>

          <div className="mt-5 flex items-center justify-between border-t border-white/[0.08] pt-4 text-[11px] text-ink-500">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3 w-3" /> Encrypted session
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Server className="h-3 w-3" /> Single-host mode
            </span>
          </div>
        </form>

        <p
          className="animate-fade-in mt-4 text-center text-[11px] text-ink-500"
          style={{ animationDelay: '180ms' }}
        >
          Configured via{' '}
          <code className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-ink-300">
            ADMIN_USERNAME
          </code>{' '}
          and{' '}
          <code className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-ink-300">
            ADMIN_PASSWORD
          </code>{' '}
          in{' '}
          <code className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-ink-300">
            .env
          </code>
        </p>
      </div>
    </div>
  );
}
