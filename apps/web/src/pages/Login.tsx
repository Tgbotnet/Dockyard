import { FormEvent, useState } from 'react';
import { api } from '../api';
import Logo from '../components/Logo';

export default function Login({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/auth/login', { method: 'POST', body: { username, password } });
      onLogin();
    } catch (err: any) {
      setError(err.message || 'Login failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full items-center justify-center bg-ink-900 px-4">
      <div className="w-full max-w-[380px]">
        <div className="mb-6 flex justify-center">
          <Logo size={36} />
        </div>
        <form
          onSubmit={submit}
          className="rounded-xl border border-ink-800 bg-ink-850 p-7 shadow-[0_24px_60px_rgba(0,0,0,0.35)]"
        >
          <h1 className="text-center text-[20px] font-semibold tracking-[-0.01em] text-ink-100">
            Login to RailClone
          </h1>
          <p className="mt-1 text-center text-[13px] text-ink-400">
            Self-hosted deployment platform
          </p>

          <div className="mt-6">
            <label htmlFor="login-username" className="mb-1.5 block text-[12px] font-medium text-ink-300">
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
              className="h-10 w-full rounded-md border border-ink-700 bg-ink-800 px-3 text-[13px] text-ink-100 placeholder-ink-500 transition-colors focus:border-brand-400"
            />
          </div>

          <div className="mt-3.5">
            <label htmlFor="login-password" className="mb-1.5 block text-[12px] font-medium text-ink-300">
              Admin password
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your admin password"
              className="h-10 w-full rounded-md border border-ink-700 bg-ink-800 px-3 text-[13px] text-ink-100 placeholder-ink-500 transition-colors focus:border-brand-400"
            />
          </div>

          {error && (
            <p className="mt-3 rounded-md border border-err-400/30 bg-err-950 px-3 py-2 text-[12px] text-err-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || !username || !password}
            className="mt-4 h-10 w-full rounded-md bg-brand-500 text-[13px] font-medium text-white transition-colors hover:bg-brand-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <p className="mt-4 text-center text-[11px] text-ink-500">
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
