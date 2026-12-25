import { FormEvent, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderGit2, LogOut, Plus, Trash2, X } from 'lucide-react';
import { api, statusStyle, timeAgo } from '../api';
import type { Project } from '../types';
import Logo from '../components/Logo';

export default function Dashboard({ onLogout }: { onLogout: () => void }) {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [me, setMe] = useState<{ user: string; lastLogin: { username: string; at: string } | null } | null>(
    null
  );
  const inputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    try {
      setProjects(await api<Project[]>('/projects'));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    api('/auth/me')
      .then(setMe)
      .catch(() => {});
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (creating) inputRef.current?.focus();
  }, [creating]);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const p = await api('/projects', { method: 'POST', body: { name: name.trim() } });
      setName('');
      navigate(`/projects/${p.id}`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(p: Project, e: React.MouseEvent) {
    e.stopPropagation();
    if (!confirm(`Delete project "${p.name}"? All services and containers will be removed.`)) return;
    try {
      await api(`/projects/${p.id}`, { method: 'DELETE' });
      setProjects((prev) => prev.filter((x) => x.id !== p.id));
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    onLogout();
  }

  return (
    <div className="flex h-full overflow-hidden bg-ink-900">
      {/* Sidebar (Railway 2026 dashboard layout) */}
      <aside className="flex w-[232px] shrink-0 flex-col border-r border-ink-800 bg-ink-950">
        <button
          onClick={() => navigate('/')}
          className="flex items-center gap-2.5 px-4 py-4 text-left"
        >
          <Logo size={28} />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-semibold text-ink-100">RailClone</span>
            <span className="block truncate text-[11px] text-ink-500">Self-hosted</span>
          </span>
        </button>

        <nav className="mt-3 flex-1 space-y-0.5 px-2.5">
          <button
            className="flex w-full items-center gap-2.5 rounded-md bg-ink-800 px-2.5 py-2 text-[13px] font-medium text-ink-100"
          >
            <FolderGit2 size={15} className="text-ink-300" /> Projects
          </button>
          <button
            onClick={() => setCreating(true)}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] text-ink-400 transition-colors hover:bg-ink-800/70 hover:text-ink-100"
          >
            <Plus size={15} /> New project
          </button>
        </nav>

        <div className="border-t border-ink-800 p-2.5">
          <div className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-ink-700 bg-ink-800 text-[11px] font-semibold text-ink-200">
                {(me?.user || 'admin').slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[12px] font-medium text-ink-200">
                  {me?.user || 'admin'}
                </span>
                <span className="block truncate text-[10px] text-ink-500">
                  {me?.lastLogin ? `Last login ${timeAgo(me.lastLogin.at)}` : 'Local instance'}
                </span>
              </span>
            </div>
            <button
              onClick={logout}
              title="Sign out"
              className="rounded-md p-1.5 text-ink-500 transition-colors hover:bg-ink-800 hover:text-ink-100"
            >
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl px-8 py-8">
          <div className="flex items-center justify-between gap-4">
            <h1 className="text-[22px] font-semibold tracking-[-0.01em] text-ink-100">Projects</h1>
            <button
              onClick={() => setCreating((c) => !c)}
              className="flex items-center gap-1.5 rounded-md bg-brand-500 px-3 py-1.5 text-[13px] font-medium text-white transition-colors hover:bg-brand-400"
            >
              {creating ? <X size={14} /> : <Plus size={14} />} {creating ? 'Cancel' : 'New Project'}
            </button>
          </div>

          {creating && (
            <form
              onSubmit={create}
              className="mt-4 flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-850 p-2"
            >
              <input
                ref={inputRef}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="New project name"
                className="h-9 flex-1 rounded-md border border-ink-700 bg-ink-800 px-3 text-[13px] text-ink-100 placeholder-ink-500 transition-colors focus:border-brand-400"
              />
              <button
                type="submit"
                disabled={busy || !name.trim()}
                className="h-9 rounded-md bg-brand-500 px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-brand-400 disabled:opacity-50"
              >
                {busy ? 'Creating…' : 'Create'}
              </button>
            </form>
          )}

          <div className="mt-2.5 flex items-center gap-3 text-[12px] text-ink-500">
            <span>
              {projects.length} Project{projects.length === 1 ? '' : 's'}
            </span>
            <span className="text-ink-700">·</span>
            <span>Sorted by recently created</span>
          </div>

          {error && (
            <div className="mt-4 rounded-md border border-err-400/30 bg-err-950 px-3.5 py-2.5 text-[13px] text-err-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="mt-10 text-[13px] text-ink-400">Loading projects…</div>
          ) : projects.length === 0 && !creating ? (
            <div className="mt-8 flex flex-col items-center justify-center rounded-xl border border-dashed border-ink-700 py-20 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-lg border border-ink-700 bg-ink-850 text-ink-400">
                <FolderGit2 size={19} />
              </div>
              <div className="text-[14px] font-medium text-ink-100">No projects yet</div>
              <p className="mt-1 max-w-sm text-[12px] text-ink-400">
                Create a project, then add a Git repo, a Docker image, or a one-click database.
              </p>
              <button
                onClick={() => setCreating(true)}
                className="mt-4 flex items-center gap-1.5 rounded-md bg-brand-500 px-3 py-1.5 text-[13px] font-medium text-white hover:bg-brand-400"
              >
                <Plus size={14} /> New Project
              </button>
            </div>
          ) : (
            <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {projects.map((p) => {
                const st = statusStyle(p.status);
                return (
                  <div
                    key={p.id}
                    onClick={() => navigate(`/projects/${p.id}`)}
                    className="group relative flex min-h-[136px] cursor-pointer flex-col rounded-lg border border-ink-800 bg-ink-850 p-4 transition-colors hover:border-ink-700 hover:bg-ink-800"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate text-[14px] font-semibold text-ink-100">{p.name}</div>
                        <div className="mt-1 text-[12px] text-ink-400">
                          {p.service_count ?? 0} service{p.service_count === 1 ? '' : 's'} ·{' '}
                          {p.environment_count ?? 1} environment{((p.environment_count ?? 1) > 1 ? 's' : '')}
                        </div>
                      </div>
                      <button
                        onClick={(e) => remove(p, e)}
                        title="Delete project"
                        className="rounded-md p-1.5 text-ink-500 opacity-0 transition-colors hover:bg-err-950 hover:text-err-300 group-hover:opacity-100"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>

                    <div className="mt-auto flex items-center justify-between pt-5 text-[12px]">
                      <span className={`inline-flex items-center gap-1.5 ${st.text}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                        {st.label}
                      </span>
                      <span className="text-ink-500">{timeAgo(p.created_at)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
