import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { Project } from '../types';

export interface AuthUser {
  user: string;
  lastLogin: { username: string; at: string } | null;
}

interface AuthContextValue {
  status: 'checking' | 'in' | 'out' | 'offline';
  user: AuthUser | null;
  projects: Project[];
  projectsLoaded: boolean;
  refreshAuth: () => Promise<void>;
  refreshProjects: () => Promise<Project[]>;
  setAuthenticated: (u?: AuthUser | null) => void;
  logout: () => Promise<void>;
  openNewProject: boolean;
  setOpenNewProject: (v: boolean) => void;
  paletteOpen: boolean;
  setPaletteOpen: (v: boolean) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<'checking' | 'in' | 'out' | 'offline'>('checking');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [openNewProject, setOpenNewProject] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const navigate = useNavigate();

  const refreshProjects = useCallback(async (): Promise<Project[]> => {
    try {
      const list = await api<Project[]>('/projects');
      setProjects(list);
      setProjectsLoaded(true);
      return list;
    } catch {
      return [];
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const me = await api<{ authenticated: boolean; user: string; lastLogin: any }>('/auth/me');
      setUser({ user: me.user || 'admin', lastLogin: me.lastLogin || null });
      setStatus('in');
      void refreshProjects();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        setStatus('out');
      } else {
        setStatus('offline');
      }
    }
  }, [refreshProjects]);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  // Global Cmd/Ctrl+K shortcut (individual pages like Project can handle their own palette too).
  useEffect(() => {
    if (status !== 'in') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (window.location.pathname.startsWith('/projects/')) return;
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [status]);

  const setAuthenticated = useCallback(
    (u?: AuthUser | null) => {
      if (u) setUser(u);
      setStatus('in');
      void refreshAuth();
    },
    [refreshAuth]
  );

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    setUser(null);
    setProjects([]);
    setProjectsLoaded(false);
    setStatus('out');
    navigate('/');
  }, [navigate]);

  return (
    <AuthContext.Provider
      value={{
        status,
        user,
        projects,
        projectsLoaded,
        refreshAuth,
        refreshProjects,
        setAuthenticated,
        logout,
        openNewProject,
        setOpenNewProject,
        paletteOpen,
        setPaletteOpen,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
