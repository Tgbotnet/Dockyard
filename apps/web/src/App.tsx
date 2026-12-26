import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { api, ApiError } from './api';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import ProjectPage from './pages/Project';
import HealthPage from './pages/Health';
import ActivityPage from './pages/Activity';
import ObservabilityPage from './pages/Observability';
import TemplatesPage from './pages/Templates';
import Logo from './components/Logo';

export default function App() {
  const [auth, setAuth] = useState<'checking' | 'in' | 'out'>('checking');

  const check = async () => {
    try {
      await api('/auth/me');
      setAuth('in');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setAuth('out');
      else setAuth('out');
    }
  };

  useEffect(() => {
    void check();
  }, []);

  if (auth === 'checking') {
    return (
      <div className="flex h-full items-center justify-center bg-ink-900 text-sm text-ink-400">
        <div className="flex items-center gap-3">
          <Logo size={26} />
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand-400 border-t-transparent" />
        </div>
      </div>
    );
  }

  if (auth === 'out') {
    return <Login onLogin={() => setAuth('in')} />;
  }

  return (
    <Routes>
      <Route path="/" element={<Dashboard onLogout={() => setAuth('out')} />} />
      <Route path="/health" element={<HealthPage onLogout={() => setAuth('out')} />} />
      <Route path="/activity" element={<ActivityPage onLogout={() => setAuth('out')} />} />
      <Route path="/observability" element={<ObservabilityPage onLogout={() => setAuth('out')} />} />
      <Route path="/templates" element={<TemplatesPage onLogout={() => setAuth('out')} />} />
      <Route path="/projects/:id" element={<ProjectPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function useLogout(onLogout: () => void) {
  const navigate = useNavigate();
  return async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    onLogout();
    navigate('/');
  };
}
