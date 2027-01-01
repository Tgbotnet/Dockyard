import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { RefreshCw, WifiOff } from 'lucide-react';
import { useAuth } from './context/AuthContext';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import ProjectPage from './pages/Project';
import HealthPage from './pages/Health';
import ActivityPage from './pages/Activity';
import ObservabilityPage from './pages/Observability';
import TemplatesPage from './pages/Templates';
import ProxyPage from './pages/Proxy';
import CommandPalette from './components/CommandPalette';
import Logo from './components/Logo';

export default function App() {
  const { status, refreshAuth, paletteOpen, setPaletteOpen } = useAuth();
  const location = useLocation();

  if (status === 'checking') {
    return (
      <div className="flex h-full items-center justify-center bg-transparent text-sm text-ink-400">
        <div className="animate-pop-in flex flex-col items-center gap-4">
          <div className="relative flex h-14 w-14 items-center justify-center rounded-[18px] border border-white/15 bg-white/[0.04] shadow-[0_18px_46px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.2)] backdrop-blur-xl">
            <Logo size={34} />
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-400">
            <span className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-white/75 border-t-transparent" />
            Connecting
          </div>
        </div>
      </div>
    );
  }

  if (status === 'offline') {
    return (
      <div className="flex h-full items-center justify-center bg-transparent px-4 pb-safe">
        <div className="animate-pop-in ios-sheet w-full max-w-[404px] rounded-[24px] p-7 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[14px] border border-err-400/25 bg-err-950/75 text-err-300 shadow-[inset_0_1px_0_rgba(255,200,200,0.12)]">
            <WifiOff className="h-5 w-5" />
          </span>
          <h1 className="mt-4 font-display text-[20px] font-semibold tracking-[-0.025em] text-white">
            Cannot reach Dockyard API
          </h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-ink-400">
            Check that the API container is running and responding on{' '}
            <code className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[11.5px] text-ink-200">
              /api/health
            </code>
            .
          </p>
          <button
            onClick={() => void refreshAuth()}
            className="btn-primary btn-sheen mt-5 inline-flex h-10 items-center gap-2 rounded-[12px] px-5 text-[13px] font-semibold text-ink-950"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry connection
          </button>
        </div>
      </div>
    );
  }

  if (status === 'out') {
    return <Login returnTo={location.pathname + location.search} />;
  }

  return (
    <>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/health" element={<HealthPage />} />
        <Route path="/activity" element={<ActivityPage />} />
        <Route path="/observability" element={<ObservabilityPage />} />
        <Route path="/templates" element={<TemplatesPage />} />
        <Route path="/proxy" element={<ProxyPage />} />
        <Route path="/projects/:id" element={<ProjectPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {!location.pathname.startsWith('/projects/') && (
        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      )}
    </>
  );
}
