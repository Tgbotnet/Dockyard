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
      <div className="flex h-full items-center justify-center bg-ink-900 text-sm text-ink-400">
        <div className="flex items-center gap-3">
          <Logo size={28} />
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-400 border-t-transparent" />
        </div>
      </div>
    );
  }

  if (status === 'offline') {
    return (
      <div className="flex h-full items-center justify-center bg-ink-900 px-4">
        <div className="w-full max-w-[400px] rounded-[14px] border border-ink-700 bg-ink-850 p-6 text-center shadow-2xl">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-[12px] border border-err-400/25 bg-err-950 text-err-300">
            <WifiOff className="h-5 w-5" />
          </span>
          <h1 className="mt-3 font-display text-[18px] font-semibold text-ink-100">
            Cannot reach Dockyard API
          </h1>
          <p className="mt-1.5 text-[13px] text-ink-400">
            Check that the API container is running and responding on <code className="font-mono text-ink-300">/api/health</code>.
          </p>
          <button
            onClick={() => void refreshAuth()}
            className="btn-primary btn-sheen mt-5 inline-flex h-9 items-center gap-2 rounded-[10px] px-4 text-[13px] font-semibold text-ink-950"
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
