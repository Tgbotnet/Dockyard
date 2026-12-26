import { FormEvent, useState } from 'react';
import { api } from '../api';
import Logo from '../components/Logo';

export default function Login({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/auth/login', { method: 'POST', body: { username, password } });
      onLogin();
    } catch (err: any) {
      setError(err.message || 'Login failed');
      setShake((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-enter relative flex h-full items-center justify-center overflow-hidden bg-ink-900 px-4">
      <div className="nebula" />
      <div className="canvas-dots opacity-70" />
      <div className="relative w-full max-w-[380px]">
        <div className="animate-pop-in mb-6 flex flex-col items-center gap-3">
          <Logo size={40} />
          <div className="text-center">
            <h1 className="font-display text-[22px] font-semibold leading-[1.15] tracking-[-0.015em] text-ink-100">
              Login to RailClone
            </h1>
            <p className="mt-1 text-[13px] text-ink-400">Self-hosted deployment platform</p>
          </div>
        </div>
        <form
          key={shake}
          onSubmit={submit}
          className={`rounded-[14px] border border-ink-700 bg-ink-850/90 p-5 shadow-[0_24px_60px_rgba(5,3,12,0.55)] backdrop-blur sm:p-7 ${
            shake > 0 && error ? 'animate-shake' : 'animate-pop-in'
          }`}
          style={{ animationDelay: shake > 0 ? undefined : '60ms' }}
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
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your admin password"
              className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-800 px-3 text-[13px] text-ink-100 placeholder-ink-500 transition-colors duration-150 focus:border-brand-400"
            />
          </div>

          {error && (
            <p className="animate-pop-in mt-3 rounded-[10px] border border-err-400/30 bg-err-950 px-3 py-2 text-[12px] text-err-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || !username || !password}
            className="btn-sheen btn-primary mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] text-[13px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/70 border-t-transparent" />}
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <p className="animate-fade-in mt-4 text-center text-[11px] text-ink-500" style={{ animationDelay: '180ms' }}>
          Set{' '}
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
