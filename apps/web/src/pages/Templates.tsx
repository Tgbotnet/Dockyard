import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Database, Layers, Zap } from 'lucide-react';
import { api } from '../api';
import Sidebar, { MobileTopBar } from '../components/Sidebar';
import type { Project } from '../types';

interface CatalogTemplate {
  id: string;
  label: string;
  description: string;
  image: string;
  port: number;
  inUse: number;
}

export default function TemplatesPage({ onLogout }: { onLogout: () => void }) {
  const navigate = useNavigate();
  const [items, setItems] = useState<CatalogTemplate[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [me, setMe] = useState<{ user: string; lastLogin: { username: string; at: string } | null } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    api<CatalogTemplate[]>('/templates/catalog')
      .then(setItems)
      .catch((err: any) => setError(err.message))
      .finally(() => setLoading(false));
    api<Project[]>('/projects').then(setProjects).catch(() => {});
    api('/auth/me').then(setMe).catch(() => {});
  }, []);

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
      <Sidebar
        active="templates"
        projects={projects}
        me={me}
        onNewProject={() => navigate('/')}
        onLogout={logout}
        mobileOpen={menuOpen}
        onMobileClose={() => setMenuOpen(false)}
      />
      <main className="relative flex flex-1 flex-col overflow-hidden">
        <MobileTopBar onMenu={() => setMenuOpen(true)} />
        <div className="relative flex-1 overflow-y-auto">
          <div className="nebula" />
          <div className="relative mx-auto max-w-[1100px] px-4 py-5 sm:px-6 sm:py-7 lg:px-8 lg:py-8">
            <div className="animate-fade-in">
              <h1 className="font-display text-[24px] font-semibold leading-[1.12] tracking-[-0.02em] text-ink-100 sm:text-[28px]">
                Templates
              </h1>
              <p className="mt-1.5 text-[12px] text-ink-400">
                One-click databases you can add to any project. Credentials and a persistent volume are provisioned for you.
              </p>
            </div>

            {error && (
              <div className="animate-pop-in mt-4 rounded-lg border border-err-400/30 bg-err-950 px-3.5 py-2.5 text-[13px] text-err-300">
                {error}
              </div>
            )}

            {loading ? (
              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-[132px] rounded-[14px] border border-ink-700 bg-ink-850 p-4">
                    <div className="skeleton h-4 w-28 rounded" />
                    <div className="skeleton mt-3 h-3 w-48 rounded" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="stagger mt-6 grid gap-4 sm:grid-cols-2">
                {items.map((t, idx) => {
                  const Icon = t.id === 'redis' ? Zap : Database;
                  return (
                    <div
                      key={t.id}
                      style={{ animationDelay: `${Math.min(idx, 8) * 40}ms` }}
                      className="group rounded-[14px] border border-ink-700 bg-ink-850 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-ink-600 hover:shadow-[0_16px_40px_rgba(5,3,12,0.45)]"
                    >
                      <div className="flex items-start gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-ink-700 bg-ink-800 text-info-300">
                          <Icon size={17} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[15px] font-semibold text-ink-100">{t.label}</span>
                            {t.inUse > 0 && (
                              <span className="shrink-0 rounded-md bg-ink-800 px-1.5 py-0.5 font-mono text-[10px] text-ink-400">
                                {t.inUse} deployed
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-[12px] leading-5 text-ink-400">{t.description}</p>
                        </div>
                      </div>
                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-ink-800 pt-3">
                        <span className="truncate font-mono text-[10px] text-ink-500">{t.image}</span>
                        <button
                          onClick={() => navigate('/')}
                          className="btn-sheen btn-primary flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] px-3 text-[12px] font-semibold text-white"
                        >
                          <Layers size={12} /> Use in a project
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
