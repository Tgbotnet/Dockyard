import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  BaseEdge,
  Connection,
  Edge as RFEdge,
  EdgeProps,
  getSmoothStepPath,
  Handle,
  MarkerType,
  MiniMap,
  Node,
  NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
} from '@xyflow/react';
import {
  Activity,
  Box,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Database,
  ExternalLink,
  GitBranch,
  Globe,
  HardDrive,
  HeartPulse,
  Keyboard,
  LayoutGrid,
  LogOut,
  Map as MapIcon,
  Maximize2,
  Minus,
  Play,
  Plus,
  Search,
  Settings,
  Share2,
  Shield,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { api, statusStyle, timeAgo, wsUrl } from '../api';
import { CanvasData, Service, TemplateInfo } from '../types';
import { useAuth } from '../context/AuthContext';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import Logo from '../components/Logo';
import Inspector, { InspectorTab } from '../components/Inspector';
import ProjectSettings from '../components/ProjectSettings';
import CommandPalette from '../components/CommandPalette';
import NewServiceModal from '../components/NewServiceModal';
import LogsModal from '../components/LogsModal';
import { ConfirmDialog, PromptDialog } from '../components/ConfirmDialog';
import { useToast } from '../components/Toast';

interface ServiceNodeData extends Record<string, unknown> {
  service: Service;
  baseDomain: string;
  proxyPort: string;
  publicHost: string;
  selected: boolean;
  onQuickAction: (serviceId: string, action: 'logs' | 'redeploy' | 'stop' | 'terminal' | 'restart') => void;
}

function ServiceNode({ data }: NodeProps<Node<ServiceNodeData>>) {
  const { service: svc, selected, onQuickAction } = data;
  const status = svc.status || 'idle';
  const st = statusStyle(status);
  const isDb = svc.check_type === 'tcp';
  const domain = svc.domains?.[0]?.host;
  const subline = domain
    ? domain
    : svc.host_port
      ? `:${svc.host_port} · TCP`
      : svc.internalUrl || (svc.source_type === 'repo' ? svc.repo_url : svc.image) || '';
  const age = svc.latestDeployment?.finished_at || svc.latestDeployment?.created_at;
  const isBuilding = status === 'building' || status === 'deploying' || status === 'queued';

  return (
    <div
      className={`group relative w-[286px] rounded-[20px] border bg-gradient-to-b from-[#1b1e20]/96 to-[#111314]/96 px-4 py-3.5 text-left backdrop-blur-2xl transition-all duration-300 ${
        isBuilding ? 'node-building' : 'node-card'
      } ${
        selected
          ? 'border-[#cdd0c8]/85 shadow-[0_0_0_1px_rgba(161,163,154,0.45),0_28px_68px_rgba(161,163,154,0.14),inset_0_1px_0_rgba(205,208,200,0.3)]'
          : isBuilding
            ? 'border-warn-400/40'
            : 'border-white/[0.11] shadow-[0_18px_44px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.12)] hover:-translate-y-[3px] hover:border-[#a1a39a]/35 hover:shadow-[0_26px_58px_rgba(0,0,0,0.78),inset_0_1px_0_rgba(205,208,200,0.2)]'
      }`}
    >
      <Handle type="target" position={Position.Left} className="!-left-[5px]" />
      <Handle type="target" position={Position.Top} className="!-top-[5px]" />

      {/* Hover quick actions (Liquid Glass capsule) */}
      <div className="pointer-events-none absolute -top-11 right-1 flex translate-y-2 items-center gap-0.5 rounded-[12px] border border-[#a1a39a]/24 bg-[#181b1c]/94 p-1 opacity-0 shadow-[0_14px_34px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(205,208,200,0.18)] backdrop-blur-2xl transition-all duration-200 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100">
        {domain && (
          <a
            href={`https://${domain}`}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            title="Open public domain"
            className="flex h-7 w-7 items-center justify-center rounded-[7px] text-ink-300 transition hover:bg-white/10 hover:text-white"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
        <button
          onClick={(e) => {
            e.stopPropagation();
            onQuickAction(svc.id, 'logs');
          }}
          title="View logs"
          className="flex h-7 w-7 items-center justify-center rounded-[7px] text-ink-300 transition hover:bg-white/10 hover:text-info-300"
        >
          <Activity className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onQuickAction(svc.id, 'terminal');
          }}
          title="Open shell"
          className="flex h-7 w-7 items-center justify-center rounded-[7px] text-ink-300 transition hover:bg-white/10 hover:text-white"
        >
          <Terminal className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onQuickAction(svc.id, 'redeploy');
          }}
          title="Redeploy"
          className="flex h-7 w-7 items-center justify-center rounded-[7px] text-ink-300 transition hover:bg-white/10 hover:text-ok-300"
        >
          <Play className="h-3.5 w-3.5" />
        </button>
        {status === 'active' && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onQuickAction(svc.id, 'stop');
            }}
            title="Stop"
            className="flex h-7 w-7 items-center justify-center rounded-[7px] text-ink-300 transition hover:bg-white/10 hover:text-err-300"
          >
            <Square className="h-3 w-3" />
          </button>
        )}
      </div>

      <div className="flex items-start gap-3">
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] border shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] transition-transform duration-200 group-hover:scale-105 ${
            isDb
              ? 'border-info-400/20 bg-info-950/80 text-info-300'
              : svc.source_type === 'repo'
                ? 'border-white/15 bg-white/[0.06] text-white'
                : 'border-ok-400/20 bg-ok-950/80 text-ok-300'
          }`}
        >
          {isDb ? (
            <Database className="h-4.5 w-4.5" />
          ) : svc.source_type === 'repo' ? (
            <GitBranch className="h-4.5 w-4.5" />
          ) : (
            <Globe className="h-4.5 w-4.5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-[15px] font-semibold tracking-[-0.02em] text-white">
            {svc.name}
          </div>
          <div className="mt-0.5 truncate font-mono text-[10.5px] text-ink-500">{subline}</div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-[11.5px]">
        <span className={`flex items-center gap-2 font-medium ${st.text}`}>
          <span
            className={`h-2 w-2 rounded-full ${st.dot} ${
              status === 'active'
                ? 'status-beacon text-ok-400'
                : isBuilding
                  ? 'animate-breathe'
                  : ''
            }`}
          />
          {age ? `${timeAgo(age)}` : st.label}
          <span className="font-normal text-ink-500">
            · {svc.source_type === 'repo' ? 'Git' : 'Image'}
          </span>
        </span>
        {svc.port && (
          <span className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[9.5px] text-ink-400">
            :{svc.port}
          </span>
        )}
      </div>

      {(svc.volumes?.length || 0) > 0 && (
        <div className="mt-2.5 flex items-center gap-1.5 border-t border-ink-700/70 pt-2 text-[10.5px] text-ink-500">
          <HardDrive className="h-3 w-3" />
          <span className="truncate font-mono">
            {svc.volumes![0].name} · {svc.volumes![0].mount_path}
          </span>
        </div>
      )}

      <Handle type="source" position={Position.Right} className="!-right-[5px]" />
      <Handle type="source" position={Position.Bottom} className="!-bottom-[5px]" />
    </div>
  );
}

function FlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected }: EdgeProps) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 16 });
  return (
    <BaseEdge
      id={id}
      path={path}
      className={selected ? 'edge-flow' : 'edge-flow opacity-75'}
      style={{
        stroke: selected ? '#a1a39a' : 'rgba(161, 163, 154, 0.56)',
        strokeWidth: selected ? 2 : 1.5,
        strokeDasharray: '6 5',
      }}
    />
  );
}

const nodeTypes = { service: ServiceNode };
const edgeTypes = { flow: FlowEdge };

const AUTO_FIT_OPTIONS = { padding: 0.14, minZoom: 0.75, maxZoom: 1 } as const;
const MANUAL_FIT_OPTIONS = { padding: 0.14, minZoom: 0.5, maxZoom: 1, duration: 250 } as const;

function ProjectCanvasInner() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const { user, logout, refreshProjects } = useAuth();
  const rf = useReactFlow();

  const [envId, setEnvId] = useState<string | undefined>(searchParams.get('env') || undefined);
  const [canvas, setCanvas] = useState<CanvasData | null>(null);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [selectedServiceId, setSelectedServiceId] = useState<string | null>(searchParams.get('service'));
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>(
    (searchParams.get('tab') as InspectorTab) || 'deployments'
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newSource, setNewSource] = useState<'repo' | 'image' | 'template'>('repo');
  const [logs, setLogs] = useState<{
    open: boolean;
    serviceId: string;
    serviceName: string;
    deploymentId: string | null;
    mode: 'build' | 'runtime';
  }>({ open: false, serviceId: '', serviceName: '', deploymentId: null, mode: 'build' });

  const [activityOpen, setActivityOpen] = useState(true);
  const [showMinimap, setShowMinimap] = useState(false);
  const [snapToGrid, setSnapToGrid] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [envMenuOpen, setEnvMenuOpen] = useState(false);
  const [createEnvOpen, setCreateEnvOpen] = useState(false);
  const [deleteEnvTarget, setDeleteEnvTarget] = useState<{ id: string; name: string } | null>(null);

  // Inline rename
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState('');

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<ServiceNodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<RFEdge>([]);
  const nodesInitialized = useNodesInitialized();
  const fittedRef = useRef(false);
  const canvasRef = useRef<CanvasData | null>(null);
  canvasRef.current = canvas;

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const qs = envId ? `?environmentId=${encodeURIComponent(envId)}` : '';
      const data = await api<CanvasData>(`/projects/${id}${qs}`);
      setCanvas(data);
      if (!envId && data.environment?.id) setEnvId(data.environment.id);
    } catch (e: any) {
      if (e.status === 404) {
        toast.err('Project not found');
        navigate('/');
      }
    }
  }, [id, envId, navigate, toast]);

  useEffect(() => {
    fittedRef.current = false;
    void load();
    api<TemplateInfo[]>('/templates').then(setTemplates).catch(() => {});
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void load();
  }, [envId, load]);

  // Honor ?new=repo|image deep link from Dashboard quick-start
  useEffect(() => {
    const n = searchParams.get('new');
    if (n === 'repo' || n === 'image' || n === 'template') {
      setNewSource(n);
      setNewOpen(true);
      searchParams.delete('new');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Real-time WebSocket environment event updates (eliminates sluggish delay!)
  const activeEnvId = canvas?.environment?.id || envId;
  useEffect(() => {
    if (!activeEnvId) return;
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(wsUrl(`/ws/events/${activeEnvId}`));
      ws.onmessage = () => {
        void load();
      };
    } catch {
      /* fallback polling covers it */
    }
    return () => {
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    };
  }, [activeEnvId, load]);

  useVisibilityPolling(load, 5000, true);

  const handleQuickAction = useCallback(
    async (serviceId: string, action: 'logs' | 'redeploy' | 'stop' | 'terminal' | 'restart') => {
      const currentCanvas = canvasRef.current;
      const svc = currentCanvas?.services.find((s) => s.id === serviceId);
      const currentEnv = currentCanvas?.environment?.id;
      if (!svc || !currentEnv) return;
      if (action === 'logs') {
        setLogs({
          open: true,
          serviceId: svc.id,
          serviceName: svc.name,
          deploymentId: svc.latestDeployment?.id || null,
          mode: svc.status === 'active' ? 'runtime' : 'build',
        });
      } else if (action === 'terminal') {
        setSelectedServiceId(svc.id);
        setInspectorTab('terminal');
      } else if (action === 'restart') {
        try {
          await api(`/services/${svc.id}/restart`, {
            method: 'POST',
            body: { environmentId: currentEnv },
          });
          toast.ok(`Restarted ${svc.name}`);
          void load();
        } catch (e: any) {
          toast.err(e.message);
        }
      } else if (action === 'redeploy') {
        try {
          const dep = await api<{ id: string }>(`/services/${svc.id}/deploy`, {
            method: 'POST',
            body: { environmentId: currentEnv },
          });
          toast.ok(`Redeploying ${svc.name}`);
          setLogs({
            open: true,
            serviceId: svc.id,
            serviceName: svc.name,
            deploymentId: dep.id,
            mode: 'build',
          });
          void load();
        } catch (e: any) {
          toast.err(e.message);
        }
      } else if (action === 'stop') {
        try {
          await api(`/services/${svc.id}/stop`, {
            method: 'POST',
            body: { environmentId: currentEnv },
          });
          toast.ok(`Stopped ${svc.name}`);
          void load();
        } catch (e: any) {
          toast.err(e.message);
        }
      }
    },
    [load, toast]
  );

  // Sync nodes & edges while preserving drag positions, measured bounds, and edge selection.
  useEffect(() => {
    if (!canvas) return;
    setNodes((prev) => {
      const prevMap = new Map(prev.map((n) => [n.id, n]));
      return canvas.services.map((svc, idx) => {
        const old = prevMap.get(svc.id);
        const col = idx % 3;
        const row = Math.floor(idx / 3);
        const fallbackPos = { x: col * 330, y: row * 190 };
        const pos =
          old?.position ||
          (svc.pos_x !== 0 || svc.pos_y !== 0 ? { x: svc.pos_x, y: svc.pos_y } : fallbackPos);
        return {
          ...old,
          id: svc.id,
          type: 'service',
          position: pos,
          selected: svc.id === selectedServiceId,
          data: {
            service: svc,
            baseDomain: canvas.baseDomain,
            proxyPort: canvas.proxyPort,
            publicHost: canvas.publicHost,
            selected: svc.id === selectedServiceId,
            onQuickAction: handleQuickAction,
          },
        };
      });
    });

    setEdges((prev) => {
      const selectedIds = new Set(prev.filter((e) => e.selected).map((e) => e.id));
      return canvas.edges.map((e) => ({
        id: e.id,
        source: e.source_service_id,
        target: e.target_service_id,
        type: 'flow',
        selected: selectedIds.has(e.id),
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: selectedIds.has(e.id) ? '#cdd0c8' : '#a1a39a',
          width: 14,
          height: 14,
        },
      }));
    });
  }, [canvas, selectedServiceId, handleQuickAction, setNodes, setEdges]);

  // Fit the viewport once after nodes are measured, keeping cards readable.
  // If a stray drag left a small set of nodes far apart (e.g. >900px vertical gap),
  // focus on the first node at a readable zoom instead of zooming out over empty space.
  useEffect(() => {
    if (fittedRef.current || !nodesInitialized || !canvas || canvas.services.length === 0) return;
    fittedRef.current = true;
    const rafId = window.requestAnimationFrame(() => {
      const current = rf.getNodes();
      if (current.length > 0 && current.length <= 4) {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const n of current) {
          const w = n.measured?.width ?? 278;
          const h = n.measured?.height ?? 120;
          minX = Math.min(minX, n.position.x);
          minY = Math.min(minY, n.position.y);
          maxX = Math.max(maxX, n.position.x + w);
          maxY = Math.max(maxY, n.position.y + h);
        }
        if (maxY - minY > 900 || maxX - minX > 1400) {
          const first = current[0]!;
          const fw = first.measured?.width ?? 278;
          const fh = first.measured?.height ?? 120;
          void rf.setCenter(first.position.x + fw / 2, first.position.y + fh / 2, { zoom: 0.9 });
          return;
        }
      }
      void rf.fitView(AUTO_FIT_OPTIONS);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [canvas, nodesInitialized, rf]);

  const autoLayout = useCallback(async () => {
    if (!canvas || canvas.services.length === 0) return;
    // Layered topological sort based on edges
    const inDeg = new Map<string, number>();
    const children = new Map<string, string[]>();
    for (const s of canvas.services) {
      inDeg.set(s.id, 0);
      children.set(s.id, []);
    }
    for (const e of canvas.edges) {
      if (inDeg.has(e.target_service_id) && children.has(e.source_service_id)) {
        inDeg.set(e.target_service_id, (inDeg.get(e.target_service_id) || 0) + 1);
        children.get(e.source_service_id)!.push(e.target_service_id);
      }
    }
    const queue = canvas.services.filter((s) => (inDeg.get(s.id) || 0) === 0).map((s) => s.id);
    const layer = new Map<string, number>();
    for (const qid of queue) layer.set(qid, 0);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const lv = layer.get(cur) || 0;
      for (const nxt of children.get(cur) || []) {
        layer.set(nxt, Math.max(layer.get(nxt) || 0, lv + 1));
        inDeg.set(nxt, (inDeg.get(nxt) || 1) - 1);
        if (inDeg.get(nxt) === 0) queue.push(nxt);
      }
    }
    const buckets = new Map<number, Service[]>();
    for (const s of canvas.services) {
      const lv = layer.get(s.id) ?? 0;
      (buckets.get(lv) || buckets.set(lv, []).get(lv)!).push(s);
    }

    const updates: Array<{ id: string; x: number; y: number }> = [];
    Array.from(buckets.keys())
      .sort((a, b) => a - b)
      .forEach((lv, colIdx) => {
        const list = buckets.get(lv)!;
        list.forEach((svc, rowIdx) => {
          updates.push({ id: svc.id, x: colIdx * 340, y: rowIdx * 185 });
        });
      });

    setNodes((prev) =>
      prev.map((n) => {
        const u = updates.find((x) => x.id === n.id);
        return u ? { ...n, position: { x: u.x, y: u.y } } : n;
      })
    );
    setTimeout(() => rf.fitView({ ...MANUAL_FIT_OPTIONS, duration: 300 }), 40);
    await Promise.all(
      updates.map((u) =>
        api(`/services/${u.id}`, { method: 'PATCH', body: { posX: u.x, posY: u.y } }).catch(() => {})
      )
    );
    toast.ok('Canvas auto-arranged');
  }, [canvas, rf, setNodes, toast]);

  // Global keyboard shortcuts inside the project canvas
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (inInput || newOpen || logs.open || settingsOpen || paletteOpen) return;
      const k = e.key.toLowerCase();
      if (k === 'f') {
        e.preventDefault();
        rf.fitView(MANUAL_FIT_OPTIONS);
      } else if (k === 'l') {
        e.preventDefault();
        void autoLayout();
      } else if (k === 'n') {
        e.preventDefault();
        setNewSource('repo');
        setNewOpen(true);
      } else if (k === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [autoLayout, logs.open, newOpen, paletteOpen, rf, settingsOpen]);

  const onConnect = async (conn: Connection) => {
    if (!id || !canvas?.environment || !conn.source || !conn.target) return;
    try {
      await api(`/projects/${id}/edges`, {
        method: 'POST',
        body: {
          environmentId: canvas.environment.id,
          sourceServiceId: conn.source,
          targetServiceId: conn.target,
        },
      });
      await load();
    } catch (e: any) {
      toast.err(e.message);
    }
  };

  const onEdgesDelete = async (deleted: RFEdge[]) => {
    for (const e of deleted) {
      await api(`/edges/${e.id}`, { method: 'DELETE' }).catch(() => {});
    }
    await load();
  };

  const onNodeDragStop = async (_: any, node: Node) => {
    await api(`/services/${node.id}`, {
      method: 'PATCH',
      body: { posX: Math.round(node.position.x), posY: Math.round(node.position.y) },
    }).catch(() => {});
  };

  const saveRename = async () => {
    setRenaming(false);
    const clean = renameVal.trim();
    if (!canvas || !clean || clean === canvas.project.name) return;
    try {
      await api(`/projects/${canvas.project.id}`, { method: 'PATCH', body: { name: clean } });
      await load();
      void refreshProjects();
      toast.ok('Project renamed');
    } catch (e: any) {
      toast.err(e.message);
    }
  };

  const createEnv = async (name: string) => {
    if (!canvas) return;
    try {
      const env = await api<{ id: string; name: string }>(`/projects/${canvas.project.id}/environments`, {
        method: 'POST',
        body: { name },
      });
      setCreateEnvOpen(false);
      setEnvId(env.id);
      toast.ok(`Created environment “${env.name}”`);
      await load();
    } catch (e: any) {
      toast.err(e.message);
    }
  };

  const deleteEnv = async () => {
    if (!canvas || !deleteEnvTarget) return;
    try {
      await api(`/projects/${canvas.project.id}/environments/${deleteEnvTarget.id}`, {
        method: 'DELETE',
      });
      if (envId === deleteEnvTarget.id) setEnvId(undefined);
      setDeleteEnvTarget(null);
      toast.ok(`Deleted environment “${deleteEnvTarget.name}”`);
      await load();
    } catch (e: any) {
      toast.err(e.message);
    }
  };

  const addTemplate = async (tpl: TemplateInfo) => {
    if (!canvas) return;
    const count = canvas.services.length;
    const pos = { x: (count % 3) * 330, y: Math.floor(count / 3) * 190 };
    try {
      const res = await api<{ service: Service; deployment: { id: string } }>(
        `/projects/${canvas.project.id}/templates`,
        { method: 'POST', body: { type: tpl.id, environmentId: canvas.environment.id, posX: pos.x, posY: pos.y } }
      );
      toast.ok(`Deploying ${tpl.label}…`);
      setLogs({
        open: true,
        serviceId: res.service.id,
        serviceName: res.service.name,
        deploymentId: res.deployment.id,
        mode: 'build',
      });
      await load();
    } catch (e: any) {
      toast.err(e.message);
    }
  };

  const shareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.ok('Project link copied');
    } catch {
      toast.err('Clipboard unavailable in this browser context');
    }
  };

  const nextPos = useMemo(() => {
    const count = canvas?.services.length || 0;
    return { x: (count % 3) * 330, y: Math.floor(count / 3) * 190 };
  }, [canvas?.services.length]);

  const activityRows = canvas?.recentDeployments || [];
  const activeTopTab = settingsOpen
    ? 'settings'
    : selectedServiceId && inspectorTab === 'metrics'
      ? 'observability'
      : logs.open
        ? 'logs'
        : 'architecture';

  const userInitial = (user?.user || 'A').slice(0, 1).toUpperCase();

  return (
    <div className="relative flex h-full flex-col overflow-hidden text-ink-100">
      {/* Top Bar */}
      <header
        className="relative z-30 flex min-h-[56px] shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-ink-950/78 pb-2 backdrop-blur-2xl"
        style={{
          paddingTop: 'max(8px, env(safe-area-inset-top))',
          paddingLeft: 'max(12px, env(safe-area-inset-left))',
          paddingRight: 'max(12px, env(safe-area-inset-right))',
        }}
      >
        <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <button
            onClick={() => navigate('/')}
            title="Back to Projects"
            className="flex items-center gap-1.5 rounded-[10px] p-1.5 text-ink-300 transition hover:bg-white/[0.07] hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="hidden sm:inline-flex">
              <Logo size={24} />
            </span>
          </button>

          {renaming ? (
            <input
              autoFocus
              value={renameVal}
              onChange={(e) => setRenameVal(e.target.value)}
              onBlur={() => void saveRename()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveRename();
                if (e.key === 'Escape') setRenaming(false);
              }}
              className="ios-input h-8 w-[150px] rounded-[9px] px-2.5 font-display text-[14px] font-semibold text-white sm:w-[200px]"
            />
          ) : (
            <button
              onClick={() => {
                if (!canvas) return;
                setRenameVal(canvas.project.name);
                setRenaming(true);
              }}
              title="Click to rename project"
              className="max-w-[155px] truncate rounded-[9px] px-2 py-1 font-display text-[15px] font-semibold tracking-[-0.02em] text-white transition hover:bg-white/[0.07] sm:max-w-[210px] sm:text-[15px]"
            >
              {canvas?.project.name || '…'}
            </button>
          )}

          <span className="h-5 w-px bg-white/10" />

          {/* Environment dropdown */}
          <div className="relative">
            <button
              onClick={() => setEnvMenuOpen((v) => !v)}
              className="ios-control flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[12px] font-medium text-ink-100"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-ok-400 text-ok-400 status-beacon" />
              <span className="max-w-[90px] truncate sm:max-w-[140px]">
                {canvas?.environment.name || 'production'}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-ink-400" />
            </button>
            {envMenuOpen && canvas && (
              <div
                onMouseLeave={() => setEnvMenuOpen(false)}
                className="animate-slide-down ios-sheet absolute left-0 top-10 z-50 w-[220px] rounded-[16px] p-1.5"
              >
                {canvas.environments.map((env) => (
                  <div
                    key={env.id}
                    className={`flex items-center justify-between rounded-[10px] px-2.5 py-1.5 text-[12.5px] transition ${
                      env.id === canvas.environment.id
                        ? 'bg-white/[0.11] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]'
                        : 'text-ink-300 hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <button
                      onClick={() => {
                        setEnvId(env.id);
                        setEnvMenuOpen(false);
                      }}
                      className="flex-1 truncate text-left"
                    >
                      {env.name}
                    </button>
                    {!env.is_default && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setEnvMenuOpen(false);
                          setDeleteEnvTarget({ id: env.id, name: env.name });
                        }}
                        className="rounded p-0.5 text-ink-500 transition hover:text-err-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  onClick={() => {
                    setEnvMenuOpen(false);
                    setCreateEnvOpen(true);
                  }}
                  className="mt-1 flex w-full items-center gap-1.5 rounded-[10px] border-t border-white/[0.08] px-2.5 py-2 text-[12px] font-medium text-white transition hover:bg-white/[0.07]"
                >
                  <Plus className="h-3.5 w-3.5" /> New environment
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Center Tabs */}
        <nav className="hidden h-full items-center gap-5 lg:flex">
          {[
            {
              id: 'architecture',
              label: 'Architecture',
              onClick: () => {
                setSettingsOpen(false);
                setLogs((l) => ({ ...l, open: false }));
              },
            },
            {
              id: 'observability',
              label: 'Observability',
              onClick: () => {
                if (selectedServiceId) {
                  setInspectorTab('metrics');
                } else if (canvas?.services[0]) {
                  setSelectedServiceId(canvas.services[0].id);
                  setInspectorTab('metrics');
                } else {
                  navigate('/observability');
                }
              },
            },
            {
              id: 'logs',
              label: 'Logs',
              onClick: () => {
                const target =
                  canvas?.services.find((s) => s.id === selectedServiceId) || canvas?.services[0];
                if (target) {
                  setLogs({
                    open: true,
                    serviceId: target.id,
                    serviceName: target.name,
                    deploymentId: target.latestDeployment?.id || null,
                    mode: target.status === 'active' ? 'runtime' : 'build',
                  });
                } else {
                  toast.info('Add a service first to view logs');
                }
              },
            },
            {
              id: 'settings',
              label: 'Settings',
              onClick: () => {
                setSelectedServiceId(null);
                setSettingsOpen(true);
              },
            },
          ].map((t) => (
            <button
              key={t.id}
              data-active={activeTopTab === t.id}
              onClick={t.onClick}
              className={`tab-underline relative flex h-[40px] items-center text-[13px] font-medium transition ${
                activeTopTab === t.id ? 'text-white' : 'text-ink-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            onClick={() => setPaletteOpen(true)}
            className="ios-control hidden h-8 items-center gap-2 rounded-[10px] px-2.5 text-[12px] text-ink-300 md:flex"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Quick actions</span>
            <kbd className="hidden rounded-[5px] border border-white/12 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9.5px] text-ink-300 md:inline">
              ⌘K
            </kbd>
          </button>

          <button
            onClick={() => void shareLink()}
            title="Share project link"
            className="ios-control hidden h-8 w-8 items-center justify-center rounded-[10px] text-ink-200 sm:inline-flex"
          >
            <Share2 className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={() => {
              setNewSource('repo');
              setNewOpen(true);
            }}
            className="btn-primary btn-sheen hidden h-8 items-center gap-1 rounded-[10px] px-3 text-[12px] font-semibold text-ink-950 md:inline-flex"
          >
            <Plus className="h-3.5 w-3.5" /> Create
          </button>

          {/* User menu */}
          <div className="relative">
            <button
              onClick={() => setUserMenuOpen((v) => !v)}
              aria-label="Workspace menu"
              className="ios-control flex h-8 w-8 items-center justify-center rounded-full text-[12px] font-semibold text-white"
            >
              {userInitial}
            </button>
            {userMenuOpen && (
              <div
                onMouseLeave={() => setUserMenuOpen(false)}
                className="animate-slide-down ios-sheet absolute right-0 top-10 z-50 w-[204px] rounded-[16px] p-1.5"
              >
                <div className="border-b border-white/[0.08] px-2.5 py-2 text-[11px] text-ink-500">
                  Signed in as <strong className="text-white">{user?.user || 'admin'}</strong>
                </div>
                {[
                  { label: 'Projects', path: '/', icon: Box },
                  { label: 'Templates', path: '/templates', icon: Sparkles },
                  { label: 'Activity', path: '/activity', icon: Activity },
                  { label: 'Observability', path: '/observability', icon: LayoutGrid },
                  { label: 'Network proxy', path: '/proxy', icon: Shield },
                  { label: 'Database health', path: '/health', icon: HeartPulse },
                ].map((m) => {
                  const Icon = m.icon;
                  return (
                    <button
                      key={m.path}
                      onClick={() => {
                        setUserMenuOpen(false);
                        navigate(m.path);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[12px] text-ink-300 transition hover:bg-white/[0.07] hover:text-white"
                    >
                      <Icon className="h-3.5 w-3.5 text-ink-400" /> {m.label}
                    </button>
                  );
                })}
                <button
                  onClick={() => {
                    setUserMenuOpen(false);
                    setShortcutsOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[12px] text-ink-300 transition hover:bg-white/[0.07] hover:text-white"
                >
                  <Keyboard className="h-3.5 w-3.5 text-ink-400" /> Shortcuts (?)
                </button>
                <button
                  onClick={() => void logout()}
                  className="mt-1 flex w-full items-center gap-2.5 rounded-[10px] border-t border-white/[0.08] px-2.5 py-2 text-[12px] text-err-300 transition hover:bg-err-950/65"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Canvas Area */}
      <div className="canvas-surface relative flex-1 overflow-hidden">
        <div
          className={`h-full w-full transition duration-300 ${
            selectedServiceId || settingsOpen ? 'opacity-65 scale-[0.985]' : 'opacity-100 scale-100'
          }`}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            snapToGrid={snapToGrid}
            snapGrid={[20, 20]}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onEdgesDelete={onEdgesDelete}
            onNodeDragStop={onNodeDragStop}
            onNodeClick={(_, node) => {
              setSettingsOpen(false);
              setSelectedServiceId(node.id);
            }}
            onPaneClick={() => {
              setSelectedServiceId(null);
            }}
            deleteKeyCode={['Backspace', 'Delete']}
            proOptions={{ hideAttribution: true }}
            defaultViewport={{ x: 0, y: 0, zoom: 1 }}
            minZoom={0.35}
            maxZoom={1.75}
          >
            {showMinimap && (
              <MiniMap
                position="bottom-right"
                nodeColor="#a1a39a"
                maskColor="rgba(17, 19, 20, 0.78)"
                className="!rounded-[14px] !border !border-[#a1a39a]/24 !bg-ink-950/88 !shadow-[0_14px_34px_rgba(0,0,0,0.68)] !backdrop-blur-xl"
              />
            )}
          </ReactFlow>
        </div>

        {/* Floating left canvas toolbar */}
        <div className="ios-panel absolute left-3 top-3 z-20 flex flex-col overflow-hidden rounded-[15px] sm:left-4 sm:top-4">
          {[
            { icon: Maximize2, title: 'Fit view (F)', onClick: () => rf.fitView(MANUAL_FIT_OPTIONS) },
            { icon: Plus, title: 'Zoom in', onClick: () => rf.zoomIn({ duration: 180 }) },
            { icon: Minus, title: 'Zoom out', onClick: () => rf.zoomOut({ duration: 180 }) },
            { icon: LayoutGrid, title: 'Auto-layout (L)', onClick: () => void autoLayout() },
            {
              icon: MapIcon,
              title: 'Toggle minimap',
              active: showMinimap,
              onClick: () => setShowMinimap((v) => !v),
            },
          ].map((btn, i) => {
            const Icon = btn.icon;
            return (
              <button
                key={i}
                onClick={btn.onClick}
                title={btn.title}
                aria-label={btn.title}
                className={`flex h-9 w-9 items-center justify-center border-b border-white/[0.07] transition last:border-b-0 ${
                  btn.active
                    ? 'bg-white/[0.16] text-white'
                    : 'text-ink-300 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
        </div>

        {/* Empty Canvas State */}
        {canvas && canvas.services.length === 0 && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
            <div className="animate-pop-in ios-sheet pointer-events-auto w-full max-w-[450px] rounded-[24px] p-6 text-center">
              <Logo size={38} className="mx-auto" />
              <h2 className="mt-3.5 font-display text-[22px] font-semibold tracking-[-0.025em] text-white">
                Add your first service
              </h2>
              <p className="mt-1 text-[13px] text-ink-400">
                Deploy a Git repository, pull a Docker image, or spin up a managed database in seconds.
              </p>
              <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <button
                  onClick={() => {
                    setNewSource('repo');
                    setNewOpen(true);
                  }}
                  className="ios-control flex flex-col items-center gap-1.5 rounded-[14px] p-3.5 text-[12px] font-medium text-white"
                >
                  <GitBranch className="h-4 w-4 text-info-300" /> Git Repo
                </button>
                <button
                  onClick={() => {
                    setNewSource('image');
                    setNewOpen(true);
                  }}
                  className="ios-control flex flex-col items-center gap-1.5 rounded-[14px] p-3.5 text-[12px] font-medium text-white"
                >
                  <Box className="h-4 w-4 text-white" /> Image
                </button>
                <button
                  onClick={() => {
                    setNewSource('template');
                    setNewOpen(true);
                  }}
                  className="ios-control flex flex-col items-center gap-1.5 rounded-[14px] p-3.5 text-[12px] font-medium text-white"
                >
                  <Database className="h-4 w-4 text-ok-300" /> Database
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Collapsible Glass Activity Panel */}
        {canvas && canvas.services.length > 0 && !selectedServiceId && !settingsOpen && (
          <div className="ios-panel absolute right-3 top-3 z-20 hidden w-[294px] overflow-hidden rounded-[18px] md:block sm:right-4 sm:top-4">
            <button
              onClick={() => setActivityOpen((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-3 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.03]"
            >
              <span className="flex items-center gap-2">
                <Activity className="h-3.5 w-3.5 text-ink-200" /> Activity
                <span className="rounded-full border border-white/[0.1] bg-white/[0.06] px-2 py-0.5 font-mono text-[9.5px] text-ink-300 tabular-nums">
                  {activityRows.length}
                </span>
              </span>
              {activityOpen ? (
                <ChevronUp className="h-3.5 w-3.5 text-ink-400" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-ink-400" />
              )}
            </button>
            {activityOpen && (
              <div className="ios-scroll max-h-[300px] space-y-0.5 overflow-y-auto border-t border-white/[0.07] p-2">
                {activityRows.length === 0 ? (
                  <p className="py-5 text-center text-[11.5px] text-ink-500">No deployments yet.</p>
                ) : (
                  activityRows.slice(0, 8).map((d) => {
                    const st = statusStyle(d.status);
                    return (
                      <button
                        key={d.id}
                        onClick={() => {
                          setSelectedServiceId(d.service_id);
                          setInspectorTab('deployments');
                        }}
                        className="flex w-full items-start gap-2.5 rounded-[11px] px-2.5 py-2 text-left transition hover:bg-white/[0.06]"
                      >
                        <span
                          className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${st.dot} ${
                            ['building', 'deploying', 'queued'].includes(d.status)
                              ? 'animate-breathe'
                              : d.status === 'active'
                                ? 'status-beacon text-ok-400'
                                : ''
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12px] font-medium text-white">
                            {d.service_name || 'service'}
                          </div>
                          <div className="truncate text-[11px] text-ink-400">
                            {st.label} · {timeAgo(d.finished_at || d.created_at)}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        )}

        {/* Bottom Status Bar */}
        <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-10 hidden items-center justify-between text-[11px] text-ink-500 sm:flex">
          <div className="ios-panel pointer-events-auto flex items-center gap-2 rounded-full px-3.5 py-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-ok-400 text-ok-400 status-beacon" />
            <span className="font-medium text-white">{canvas?.environment.name || 'production'}</span>
            <span className="font-mono text-ink-500">*.railway.internal</span>
            <span className="mx-1 h-3 w-px bg-white/12" />
            <button
              onClick={() => setSnapToGrid((v) => !v)}
              className={`font-mono text-[10px] transition ${
                snapToGrid ? 'text-white' : 'text-ink-500 hover:text-ink-200'
              }`}
            >
              snap:{snapToGrid ? 'on' : 'off'}
            </button>
          </div>
          <span className="hidden rounded-full bg-black/35 px-3 py-1 backdrop-blur-md lg:inline">
            Drag handle → handle to link · Select link + Backspace to delete · Press ? for shortcuts
          </span>
        </div>

        {/* Phone Floating iOS Project Dock */}
        <div
          className="animate-dock-in pointer-events-none fixed inset-x-0 z-30 flex justify-center lg:hidden"
          style={{
            bottom: 'max(12px, env(safe-area-inset-bottom))',
            paddingLeft: 'max(12px, env(safe-area-inset-left))',
            paddingRight: 'max(12px, env(safe-area-inset-right))',
          }}
        >
          <nav
            aria-label="Project mobile dock"
            className="ios-dock pointer-events-auto flex w-full max-w-[410px] items-center justify-between gap-1 rounded-[28px] p-1.5"
          >
            <button
              onClick={() => navigate('/')}
              className="dock-item flex flex-1 flex-col items-center gap-1 rounded-[20px] py-2 text-ink-400 hover:text-white"
            >
              <ChevronLeft className="h-[18px] w-[18px]" />
              <span className="text-[10px] font-medium leading-none">Home</span>
            </button>
            <button
              onClick={() => {
                setSettingsOpen(false);
                setSelectedServiceId(null);
                rf.fitView(MANUAL_FIT_OPTIONS);
              }}
              className={`dock-item flex flex-1 flex-col items-center gap-1 rounded-[20px] py-2 transition ${
                !selectedServiceId && !settingsOpen
                  ? 'bg-white/[0.16] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]'
                  : 'text-ink-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="h-[18px] w-[18px]" />
              <span className="text-[10px] font-medium leading-none">Canvas</span>
            </button>
            <button
              onClick={() => setPaletteOpen(true)}
              className="dock-item flex flex-1 flex-col items-center gap-1 rounded-[20px] py-2 text-ink-400 hover:text-white"
            >
              <Search className="h-[18px] w-[18px]" />
              <span className="text-[10px] font-medium leading-none">Jump</span>
            </button>
            <button
              onClick={() => {
                setSelectedServiceId(null);
                setSettingsOpen(true);
              }}
              className={`dock-item flex flex-1 flex-col items-center gap-1 rounded-[20px] py-2 transition ${
                settingsOpen
                  ? 'bg-white/[0.16] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]'
                  : 'text-ink-400 hover:text-white'
              }`}
            >
              <Settings className="h-[18px] w-[18px]" />
              <span className="text-[10px] font-medium leading-none">Settings</span>
            </button>
            <button
              onClick={() => {
                setNewSource('repo');
                setNewOpen(true);
              }}
              aria-label="Add service"
              className="btn-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-950 shadow-[0_4px_20px_rgba(161,163,154,0.34)]"
            >
              <Plus className="h-5 w-5 stroke-[2.3]" />
            </button>
          </nav>
        </div>
      </div>

      {/* Inspector Drawer */}
      {selectedServiceId && canvas?.environment && (
        <Inspector
          serviceId={selectedServiceId}
          environmentId={canvas.environment.id}
          tab={inspectorTab}
          onTabChange={setInspectorTab}
          onClose={() => setSelectedServiceId(null)}
          onOpenLogs={(deploymentId, mode) => {
            const svc = canvas.services.find((s) => s.id === selectedServiceId);
            setLogs({
              open: true,
              serviceId: selectedServiceId,
              serviceName: svc?.name || 'service',
              deploymentId,
              mode,
            });
          }}
          onMutated={() => void load()}
          onDeleted={() => {
            setSelectedServiceId(null);
            void load();
          }}
          onCloned={(newId) => {
            void load().then(() => setSelectedServiceId(newId));
          }}
        />
      )}

      {/* Project Settings Drawer */}
      {canvas && (
        <ProjectSettings
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          project={canvas.project}
          environments={canvas.environments}
          currentEnvId={canvas.environment.id}
          onSelectEnv={(nextId) => setEnvId(nextId)}
          onChanged={() => {
            void load();
            void refreshProjects();
          }}
          onDeleted={() => {
            void refreshProjects();
            navigate('/');
          }}
        />
      )}

      {/* Modals & Palette */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        templates={templates}
        environments={canvas?.environments || []}
        currentEnvId={canvas?.environment.id}
        services={canvas?.services || []}
        onSelectService={(sid, t) => {
          setSettingsOpen(false);
          setSelectedServiceId(sid);
          if (t) setInspectorTab(t);
        }}
        onServiceAction={(sid, action) => void handleQuickAction(sid, action)}
        onAddRepo={() => {
          setNewSource('repo');
          setNewOpen(true);
        }}
        onAddImage={() => {
          setNewSource('image');
          setNewOpen(true);
        }}
        onAddTemplate={(tpl) => void addTemplate(tpl)}
        onSwitchEnv={(nextEnvId) => setEnvId(nextEnvId)}
        onCreateEnv={() => setCreateEnvOpen(true)}
        onOpenSettings={() => {
          setSelectedServiceId(null);
          setSettingsOpen(true);
        }}
        onFitView={() => rf.fitView(MANUAL_FIT_OPTIONS)}
        onAutoLayout={() => void autoLayout()}
        onDashboard={() => navigate('/')}
      />

      {canvas && (
        <NewServiceModal
          open={newOpen}
          onClose={() => setNewOpen(false)}
          projectId={canvas.project.id}
          environmentId={canvas.environment.id}
          initialSource={newSource}
          initialPos={nextPos}
          templates={templates}
          onCreated={(svc, deploymentId) => {
            void load();
            setSelectedServiceId(svc.id);
            setInspectorTab('deployments');
            if (deploymentId) {
              setLogs({
                open: true,
                serviceId: svc.id,
                serviceName: svc.name,
                deploymentId,
                mode: 'build',
              });
            }
          }}
        />
      )}

      {canvas && (
        <LogsModal
          open={logs.open}
          onClose={() => setLogs((l) => ({ ...l, open: false }))}
          serviceId={logs.serviceId}
          serviceName={logs.serviceName}
          environmentId={canvas.environment.id}
          deploymentId={logs.deploymentId}
          initialMode={logs.mode}
        />
      )}

      <PromptDialog
        open={createEnvOpen}
        title="New environment"
        description="Environments isolate deployments, variables, domains, and private networking."
        label="Environment name"
        placeholder="staging"
        confirmLabel="Create environment"
        onConfirm={(val) => void createEnv(val)}
        onCancel={() => setCreateEnvOpen(false)}
      />

      <ConfirmDialog
        open={deleteEnvTarget !== null}
        title={`Delete environment “${deleteEnvTarget?.name || ''}”?`}
        description="Stops and removes all containers, volumes, and network resources for this environment."
        confirmLabel="Delete environment"
        danger
        onConfirm={() => void deleteEnv()}
        onCancel={() => setDeleteEnvTarget(null)}
      />

      {/* Keyboard shortcuts modal */}
      {shortcutsOpen && (
        <div
          className="animate-backdrop-in fixed inset-0 z-[70] flex items-end justify-center bg-black/62 p-0 backdrop-blur-md sm:items-center sm:p-4"
          onClick={() => setShortcutsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard shortcuts"
            onClick={(e) => e.stopPropagation()}
            className="animate-sheet-up sm:animate-pop-in ios-sheet w-full rounded-t-[28px] border-b-0 px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:max-w-[400px] sm:rounded-[22px] sm:border-b sm:p-6"
          >
            <div className="mb-3 flex justify-center sm:hidden">
              <span className="ios-grabber" />
            </div>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-white">
                Keyboard shortcuts
              </h2>
              <button
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close shortcuts"
                className="flex h-8 w-8 items-center justify-center rounded-full text-ink-400 transition hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-2 text-[12.5px]">
              {[
                ['⌘ / Ctrl + K', 'Command palette'],
                ['N', 'Add new service'],
                ['F', 'Fit canvas to view'],
                ['L', 'Auto-layout services'],
                ['Backspace', 'Delete selected edge'],
                ['Esc', 'Close drawer / modal'],
                ['?', 'Toggle this cheat sheet'],
              ].map(([k, desc]) => (
                <div
                  key={k}
                  className="flex items-center justify-between border-b border-white/[0.07] pb-2.5 last:border-0 last:pb-0"
                >
                  <span className="text-ink-200">{desc}</span>
                  <kbd className="rounded-[6px] border border-white/12 bg-white/[0.06] px-2 py-0.5 font-mono text-[10.5px] text-white">
                    {k}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ProjectPage() {
  return (
    <ReactFlowProvider>
      <ProjectCanvasInner />
    </ReactFlowProvider>
  );
}
