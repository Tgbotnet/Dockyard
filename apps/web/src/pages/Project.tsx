import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Connection,
  Edge,
  EdgeProps,
  Handle,
  MarkerType,
  Node,
  Position,
  ReactFlow,
  ReactFlowInstance,
  addEdge,
  getBezierPath,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Activity,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  Command,
  Database,
  GitBranch,
  Globe,
  HardDrive,
  Loader2,
  Maximize2,
  Minus,
  Moon,
  Plus,
  Search,
  Share2,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import { api, statusStyle, timeAgo } from '../api';
import type { CanvasData, Service, TemplateInfo } from '../types';
import Inspector, { type InspectorTab } from '../components/Inspector';
import LogsModal from '../components/LogsModal';
import CommandPalette from '../components/CommandPalette';
import NewServiceModal from '../components/NewServiceModal';
import Logo from '../components/Logo';
import { useToast } from '../components/Toast';
import ProjectSettings from '../components/ProjectSettings';
import { internalHostname } from '@railclone/shared';

const EDGE_COLOR = '#4a4560';
const EDGE_MARKER = { type: MarkerType.ArrowClosed, color: EDGE_COLOR, width: 14, height: 14 };

function FlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd }: EdgeProps) {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const active = Boolean((data as any)?.active);
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{
          stroke: active ? undefined : EDGE_COLOR,
          strokeWidth: 1.5,
          strokeDasharray: active ? '5 5' : '3 5',
          strokeLinecap: 'round',
        }}
        className={active ? 'edge-flow' : undefined}
      />
    </>
  );
}

const edgeTypes = { flow: FlowEdge };

function ServiceNode({ data, selected }: { data: any; selected?: boolean }) {
  const svc: Service = data.service;
  const st = statusStyle(svc.status);
  const isDb = svc.check_type === 'tcp';
  const Icon = isDb ? Database : svc.source_type === 'repo' ? GitBranch : Globe;
  const iconColor = isDb ? 'text-info-300' : svc.source_type === 'repo' ? 'text-brand-300' : 'text-ok-400';
  const dep = svc.latestDeployment;
  const when = dep?.finished_at || dep?.started_at || dep?.created_at || null;
  const sourceLabel =
    svc.source_type === 'repo' ? ((svc.repo_url || '').includes('github') ? 'GitHub' : 'Git') : 'Docker Image';

  const status = svc.status || 'idle';
  const inProgress = status === 'building' || status === 'deploying' || status === 'queued';
  const StatusIcon =
    status === 'active'
      ? CheckCircle2
      : inProgress
        ? Loader2
        : status === 'failed' || status === 'crashed'
          ? XCircle
          : status === 'stopped'
            ? Clock
            : Circle;

  const footerText =
    status === 'active'
      ? `${timeAgo(when)} via ${sourceLabel}`
      : status === 'building'
        ? `Building ${when ? `since ${timeAgo(when)}` : '…'}`
        : status === 'deploying'
          ? `Deploying ${when ? `since ${timeAgo(when)}` : '…'}`
          : status === 'queued'
            ? 'Queued for deploy'
            : status === 'failed' || status === 'crashed'
              ? `Deployment ${status}`
              : status === 'stopped'
                ? `Sleeping since ${timeAgo(when)}`
                : 'Not deployed yet';

  const subline =
    svc.public_networking && svc.domains?.[0]?.host
      ? svc.domains[0].host
      : svc.check_type === 'tcp' && svc.host_port
        ? `:${svc.host_port}`
        : internalHostname(svc.name);

  if (isDb && status === 'active' && svc.name) {
    // Database nodes show a port and a disk drawer, like Railway.
  }

  return (
    <div
      title={svc.source_type === 'repo' ? svc.repo_url || '' : svc.image || ''}
      className={`node-card w-[284px] rounded-[14px] border bg-ink-850 px-4 py-3.5 transition-all duration-200 ${
        selected
          ? 'border-brand-400 shadow-[0_0_0_4px_rgba(169,112,255,0.14)]'
          : 'border-ink-700 hover:-translate-y-0.5 hover:border-ink-600 hover:shadow-[0_12px_30px_rgba(5,3,12,0.45)]'
      }`}
    >
      <Handle type="target" position={Position.Left} />
      <div className="flex items-start gap-3">
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-ink-700 bg-ink-800 ${iconColor}`}
        >
          <Icon size={17} />
        </div>
        <div className="min-w-0 flex-1 pt-0.5">
          <div className="truncate text-[15px] font-semibold leading-5 text-ink-100">{svc.name}</div>
          <div className="mt-0.5 truncate text-[12px] leading-4 text-ink-500">{subline}</div>
        </div>
      </div>

      <div className={`mt-4 flex items-center gap-2 text-[12.5px] leading-4 ${st.text}`}>
        <span className="relative flex h-3.5 w-3.5 shrink-0 items-center justify-center">
          <StatusIcon size={14} className={inProgress ? 'spin-slow' : ''} />
          {status === 'active' && (
            <span className="status-ring pointer-events-none absolute inset-0 rounded-full border border-ok-400" />
          )}
        </span>
        <span className="truncate">{footerText}</span>
      </div>

      {isDb && (
        <div className="-mx-4 -mb-3.5 mt-3.5 flex items-center gap-2 rounded-b-[13px] border-t border-ink-700 bg-ink-800/70 px-4 py-2 text-[11.5px] text-ink-400">
          <HardDrive size={12} className="shrink-0 text-ink-500" />
          <span className="truncate">{svc.name} disk</span>
        </div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { service: ServiceNode };

type TopTab = 'architecture' | 'observability' | 'logs' | 'settings';

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [envId, setEnvId] = useState<string | undefined>(undefined);
  const [data, setData] = useState<CanvasData | null>(null);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('deployments');
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [modal, setModal] = useState<{ open: boolean; mode: 'image' | 'repo' }>({ open: false, mode: 'image' });
  const [logs, setLogs] = useState<{ deploymentId: string; serviceId: string; isActive: boolean; title: string } | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const toastApi = useToast();
  const setToast = (text: string) => toastApi.push(text);
  const setErrorToast = (text: string) => toastApi.error(text);
  const [activityOpen, setActivityOpen] = useState(true);
  const [projectSettings, setProjectSettings] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const renameRef = useRef<HTMLInputElement>(null);
  const rfRef = useRef<ReactFlowInstance | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const d = await api<CanvasData>(`/projects/${id}${envId ? `?environmentId=${envId}` : ''}`);
      setData(d);
      if (!envId) setEnvId(d.environment.id);
      setError('');
    } catch (err: any) {
      setError(err.message);
    }
  }, [id, envId]);

  useEffect(() => {
    void load();
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    void api('/templates')
      .then(setTemplates)
      .catch(() => {});
  }, []);

  // Canvas nodes/edges derived from server data (positions preserved while dragging).
  useEffect(() => {
    if (renaming) renameRef.current?.focus();
  }, [renaming]);

  useEffect(() => {
    if (!data) return;
    setNodes((prev) => {
      const prevMap = new Map(prev.map((n) => [n.id, n]));
      return data.services.map((s) => {
        const existing = prevMap.get(s.id);
        return {
          id: s.id,
          type: 'service',
          position: existing ? existing.position : { x: s.pos_x || 80, y: s.pos_y || 80 },
          data: { service: s },
          selected: existing?.selected,
        } as Node;
      });
    });
    const serviceStatus = new Map(data.services.map((s) => [s.id, s.status]));
    setEdges(
      data.edges.map((e) => {
        const src = serviceStatus.get(e.source_service_id);
        return {
          id: e.id,
          source: e.source_service_id,
          target: e.target_service_id,
          type: 'flow',
          data: { active: src === 'active' || src === 'building' || src === 'deploying' },
          markerEnd: EDGE_MARKER,
        } as Edge;
      })
    );
  }, [data, setNodes, setEdges]);

  const onConnect = useCallback(
    async (c: Connection) => {
      if (!c.source || !c.target || !data || c.source === c.target) return;
      try {
        const edge = await api(`/projects/${id}/edges`, {
          method: 'POST',
          body: {
            environmentId: data.environment.id,
            sourceServiceId: c.source,
            targetServiceId: c.target,
          },
        });
        setEdges((eds) =>
          addEdge(
            {
              ...c,
              id: edge.id,
              type: 'flow',
              data: { active: false },
              markerEnd: EDGE_MARKER,
            },
            eds
          )
        );
      } catch (err: any) {
        setErrorToast(err.message);
      }
    },
    [data, id, setEdges]
  );

  const onNodeDragStop = useCallback(async (_e: any, node: Node) => {
    try {
      await api(`/services/${node.id}`, {
        method: 'PATCH',
        body: { posX: node.position.x, posY: node.position.y },
      });
      setData((d) =>
        d
          ? {
              ...d,
              services: d.services.map((s) =>
                s.id === node.id ? { ...s, pos_x: node.position.x, pos_y: node.position.y } : s
              ),
            }
          : d
      );
    } catch {
      /* non-critical */
    }
  }, []);

  const onEdgesDelete = useCallback(async (deleted: Edge[]) => {
    for (const e of deleted) {
      try {
        await api(`/edges/${e.id}`, { method: 'DELETE' });
      } catch {
        /* already gone */
      }
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Place new nodes on a tidy grid so they never overlap.
  const nextPos = useMemo(() => {
    const count = data?.services.length || 0;
    const cols = 3;
    return { x: 80 + (count % cols) * 310, y: 70 + Math.floor(count / cols) * 190 };
  }, [data?.services.length]);

  async function commitRename() {
    const name = renameValue.trim();
    if (!id || !name) {
      setRenaming(false);
      return;
    }
    try {
      await api(`/projects/${id}`, { method: 'PATCH', body: { name } });
      await load();
      setToast('Project renamed.');
    } catch (err: any) {
      setErrorToast(err.message);
    } finally {
      setRenaming(false);
    }
  }

  async function addTemplate(templateId: string) {
    if (!id || !data) return;
    try {
      const res = await api(`/projects/${id}/templates`, {
        method: 'POST',
        body: {
          type: templateId,
          environmentId: data.environment.id,
          posX: nextPos.x,
          posY: nextPos.y,
        },
      });
      await load();
      setSelectedId(res.service.id);
      setToast(`${templateId} database is provisioning…`);
    } catch (err: any) {
      setErrorToast(err.message);
    }
  }

  async function createEnv() {
    if (!id) return;
    const name = prompt('New environment name (e.g. staging):');
    if (!name?.trim()) return;
    try {
      const env = await api(`/projects/${id}/environments`, { method: 'POST', body: { name } });
      setEnvId(env.id);
      setSelectedId(null);
      await load();
      setToast(`Environment "${env.name}" created.`);
    } catch (err: any) {
      setErrorToast(err.message);
    }
  }

  async function deleteEnv() {
    if (!id || !data || data.environment.is_default) return;
    if (!confirm(`Delete environment "${data.environment.name}"? Its deployments and variables will be removed.`)) return;
    try {
      await api(`/projects/${id}/environments/${data.environment.id}`, { method: 'DELETE' });
      setEnvId(undefined);
      setSelectedId(null);
      await load();
    } catch (err: any) {
      setErrorToast(err.message);
    }
  }

  const selected = useMemo(
    () => data?.services.find((s) => s.id === selectedId) || null,
    [data, selectedId]
  );

  const activity = useMemo(() => {
    if (!data) return [];
    const rows: { id: string; service: string; status: string; when: string | null }[] = [];
    for (const s of data.services) {
      const d = s.latestDeployment;
      if (!d) continue;
      rows.push({
        id: `${s.id}-${d.id}`,
        service: s.name,
        status: d.status,
        when: d.finished_at || d.started_at || d.created_at,
      });
    }
    rows.sort((a, b) => new Date(b.when || 0).getTime() - new Date(a.when || 0).getTime());
    return rows.slice(0, 12);
  }, [data]);

  const activeTopTab: TopTab = projectSettings
    ? 'settings'
    : selected
      ? inspectorTab === 'metrics'
        ? 'observability'
        : inspectorTab === 'settings'
          ? 'settings'
          : 'architecture'
      : 'architecture';

  function onTopTab(tab: TopTab) {
    setProjectSettings(false);
    if (tab === 'architecture') {
      setSelectedId(null);
      return;
    }
    if (tab === 'settings' && !selected) {
      setProjectSettings(true);
      return;
    }
    if (!selected) {
      setToast(`Select a service first to open ${tab === 'observability' ? 'observability' : tab}.`);
      return;
    }
    if (tab === 'observability') setInspectorTab('metrics');
    else if (tab === 'settings') setInspectorTab('settings');
    else if (tab === 'logs') {
      const dep = selected.latestDeployment;
      if (!dep) {
        setToast('This service has no deployment yet.');
        return;
      }
      setLogs({ deploymentId: dep.id, serviceId: selected.id, isActive: dep.status === 'active', title: `${selected.name} · logs` });
    }
  }

  const palette = (
    <CommandPalette
      open={paletteOpen}
      onClose={() => setPaletteOpen(false)}
      templates={templates}
      environments={data?.environments || []}
      currentEnvId={data?.environment.id}
      onAddImage={() => setModal({ open: true, mode: 'image' })}
      onAddRepo={() => setModal({ open: true, mode: 'repo' })}
      onAddTemplate={addTemplate}
      onSelectEnv={(eid) => {
        setEnvId(eid);
        setSelectedId(null);
      }}
      onCreateEnv={createEnv}
      onGoProjects={() => navigate('/')}
    />
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-ink-900">
      {/* Top bar (Railway project header) */}
      <header className="z-30 flex h-[56px] shrink-0 items-center justify-between gap-2 border-b border-ink-700 bg-ink-950 px-2 sm:gap-3 sm:px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <button
            onClick={() => navigate('/')}
            className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 transition-colors duration-150 hover:bg-ink-800"
            title="All projects"
          >
            <Logo size={30} />
          </button>
          <span className="mx-1 h-5 w-px bg-ink-700" />
          {renaming ? (
            <input
              ref={renameRef}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitRename();
                if (e.key === 'Escape') setRenaming(false);
              }}
              className="focus-ring h-8 w-[168px] rounded-lg border border-ink-700 bg-ink-850 px-2.5 text-[14px] font-semibold text-ink-100 outline-none"
              aria-label="Project name"
            />
          ) : (
            <button
              onClick={() => {
                setRenameValue(data?.project.name || '');
                setRenaming(true);
              }}
              title="Rename project"
              className="hidden max-w-[180px] items-center gap-1.5 truncate rounded-lg px-2 py-1.5 text-[14px] font-semibold text-ink-100 transition-colors duration-150 hover:bg-ink-800 md:flex"
            >
              <span className="truncate">{data?.project.name || 'Project'}</span>
            </button>
          )}
          <span className="mx-1 h-5 w-px bg-ink-700" />
          <span className="mx-1 h-5 w-px bg-ink-700" />

          <div className="relative flex items-center">
            <select
              value={data?.environment.id || ''}
              onChange={(e) => {
                setEnvId(e.target.value);
                setSelectedId(null);
                setProjectSettings(false);
              }}
              className="h-8 cursor-pointer appearance-none rounded-lg bg-transparent pl-2 pr-7 text-[13px] font-medium text-ink-200 transition-colors duration-150 hover:bg-ink-800 focus:bg-ink-800"
              title="Environment"
            >
              {(data?.environments || []).map((env) => (
                <option key={env.id} value={env.id} className="bg-ink-850 text-ink-100">
                  {env.name}
                </option>
              ))}
            </select>
            <ChevronDown size={13} className="pointer-events-none absolute right-2 text-ink-500" />
          </div>

          <button
            onClick={createEnv}
            className="hidden h-8 items-center gap-1 rounded-lg px-2 text-[12px] text-ink-400 transition-colors duration-150 hover:bg-ink-800 hover:text-ink-100 sm:flex"
            title="New environment"
          >
            <Plus size={13} /> Env
          </button>
          {data && !data.environment.is_default && (
            <button
              onClick={deleteEnv}
              className="rounded-md p-1.5 text-ink-500 transition-colors duration-150 hover:bg-err-950 hover:text-err-300"
              title="Delete environment"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>

        {/* Project tabs */}
        <nav className="hidden h-full items-center gap-5 lg:flex">
          {(
            [
              ['architecture', 'Architecture'],
              ['observability', 'Observability'],
              ['logs', 'Logs'],
              ['settings', 'Settings'],
            ] as [TopTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => onTopTab(key)}
              data-active={activeTopTab === key}
              className={`tab-underline relative flex h-full items-center text-[13px] transition-colors duration-150 ${
                activeTopTab === key ? 'font-medium text-ink-100' : 'text-ink-400 hover:text-ink-200'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setPaletteOpen(true)}
            className="hidden h-8 items-center gap-1.5 rounded-lg border border-ink-700 px-2.5 text-[12px] text-ink-400 transition-colors duration-150 hover:border-ink-600 hover:text-ink-100 sm:flex"
            title="Command palette"
          >
            <Search size={13} />
            <span>Quick actions</span>
            <span className="ml-1 flex items-center gap-0.5 text-[10px] text-ink-500">
              <Command size={10} /> K
            </span>
          </button>
          <button
            onClick={() => {
              void navigator.clipboard?.writeText(window.location.href);
              setToast('Project link copied.');
            }}
            className="hidden h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] text-ink-400 transition-colors duration-150 hover:bg-ink-800 hover:text-ink-100 md:flex"
          >
            <Share2 size={13} /> Share
          </button>
          <button
            onClick={() => setModal({ open: true, mode: 'image' })}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-ink-600 bg-ink-800 px-2.5 text-[13px] font-medium text-ink-100 transition-colors duration-150 hover:border-ink-500 hover:bg-ink-750 sm:px-3"
          >
            <Plus size={14} /> Create
          </button>
          <span className="hidden h-8 w-8 items-center justify-center rounded-full border border-ink-700 bg-ink-800 text-[11px] font-semibold text-ink-200 sm:flex">
            A
          </span>
        </div>
      </header>

      {/* Canvas */}
      <div className="canvas-surface relative flex-1 overflow-hidden">
        <div className="nebula" />
        <div
          className={`absolute inset-0 transition-all duration-300 ease-[cubic-bezier(.2,.8,.2,1)] ${
            selected ? 'scale-[0.975] opacity-80' : ''
          }`}
        >
          {error && (
            <div className="animate-pop-in absolute inset-x-0 top-4 z-20 mx-auto w-fit rounded-lg border border-err-400/30 bg-err-950 px-3.5 py-2 text-[12px] text-err-300">
              {error}
            </div>
          )}
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onEdgesDelete={onEdgesDelete}
            onConnect={onConnect}
            onNodeDragStop={onNodeDragStop}
            onNodeClick={(_e, node) => {
              setProjectSettings(false);
              setSelectedId(node.id);
              setInspectorTab('deployments');
            }}
            onPaneClick={() => {
              setSelectedId(null);
              setProjectSettings(false);
            }}
            onInit={(inst) => {
              rfRef.current = inst;
            }}
            fitView
            fitViewOptions={{ padding: 0.35, maxZoom: 1.05 }}
            minZoom={0.3}
            maxZoom={1.6}
            proOptions={{ hideAttribution: true }}
            deleteKeyCode={['Backspace', 'Delete']}
            className="!bg-transparent"
            colorMode="dark"
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#38344f" />
          </ReactFlow>
        </div>

        {/* Left floating canvas toolbar */}
        <div className="animate-pop-in absolute left-3 top-3 z-10 flex flex-col gap-2 sm:left-4 sm:top-4" style={{ animationDelay: '80ms' }}>
          <button
            onClick={() => rfRef.current?.fitView({ padding: 0.35, duration: 400 })}
            title="Fit view"
            className="glass flex h-9 w-9 items-center justify-center rounded-[10px] text-ink-300 transition-colors duration-150 hover:text-ink-100"
          >
            <Maximize2 size={14} />
          </button>
          <div className="glass flex flex-col overflow-hidden rounded-[10px]">
            <button
              onClick={() => rfRef.current?.zoomIn({ duration: 200 })}
              title="Zoom in"
              className="flex h-9 w-9 items-center justify-center text-ink-300 transition-colors duration-150 hover:bg-white/5 hover:text-ink-100"
            >
              <Plus size={15} />
            </button>
            <div className="mx-2 h-px bg-white/10" />
            <button
              onClick={() => rfRef.current?.zoomOut({ duration: 200 })}
              title="Zoom out"
              className="flex h-9 w-9 items-center justify-center text-ink-300 transition-colors duration-150 hover:bg-white/5 hover:text-ink-100"
            >
              <Minus size={15} />
            </button>
          </div>
        </div>

        {/* Environment chip */}
        {data && (
          <div className="glass animate-pop-in absolute bottom-4 left-4 z-10 hidden items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] text-ink-400 sm:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-ok-400 status-pulse" />
            <span className="font-medium text-ink-200">{data.environment.name}</span>
            <span className="text-ink-600">·</span>
            <span className="font-mono text-[10px]">*.railway.internal</span>
          </div>
        )}

        {/* Right activity panel */}
        {data && data.services.length > 0 && !selected && (
          <aside
            className="glass animate-pop-in absolute inset-x-3 bottom-3 z-10 overflow-hidden rounded-[14px] sm:inset-x-auto sm:bottom-auto sm:right-4 sm:top-4 sm:w-[300px]"
            style={{ animationDelay: '120ms' }}
          >
            <button
              onClick={() => setActivityOpen((o) => !o)}
              className="flex w-full items-center gap-2.5 px-4 py-3 text-left"
            >
              <Activity size={15} className="text-brand-400" />
              <span className="flex-1 text-[13px] font-semibold text-ink-100">Activity</span>
              {activityOpen ? <ChevronUp size={14} className="text-ink-400" /> : <ChevronDown size={14} className="text-ink-400" />}
            </button>
            {activityOpen && (
              <div className="animate-fade-in max-h-[32vh] overflow-y-auto border-t border-white/10 px-4 py-1.5 sm:max-h-[52vh]">
                {activity.length === 0 && (
                  <div className="py-5 text-center text-[12px] text-ink-500">No activity yet.</div>
                )}
                {activity.map((a) => (
                  <div key={a.id} className="flex gap-2.5 py-2.5">
                    <span className="mt-0.5 shrink-0">
                      {a.status === 'active' ? (
                        <CheckCircle2 size={14} className="text-ok-400" />
                      ) : a.status === 'failed' || a.status === 'crashed' ? (
                        <XCircle size={14} className="text-err-400" />
                      ) : a.status === 'building' || a.status === 'deploying' || a.status === 'queued' ? (
                        <Loader2 size={14} className="spin-slow text-info-400" />
                      ) : a.status === 'stopped' ? (
                        <Moon size={14} className="text-warn-400" />
                      ) : (
                        <Clock size={14} className="text-brand-400" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-medium text-ink-100">{a.service}</div>
                      <div className="text-[12px] text-ink-400">
                        {a.status === 'active'
                          ? 'Deployment active'
                          : a.status === 'stopped'
                            ? 'Deployment slept'
                            : a.status === 'failed' || a.status === 'crashed'
                              ? 'Deployment failed'
                              : a.status === 'building'
                                ? 'Deployment building'
                                : a.status === 'deploying'
                                  ? 'Deployment deploying'
                                  : `Deployment ${a.status}`}
                      </div>
                      <div className="mt-0.5 text-[11px] text-ink-500">{timeAgo(a.when)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}

        {/* Empty state */}
        {data && data.services.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-y-auto p-4">
            <div className="node-card pointer-events-auto w-full max-w-[420px] overflow-hidden rounded-[14px] border border-ink-700 bg-ink-850/95 shadow-[0_24px_60px_rgba(5,3,12,0.55)]">
              <div className="relative border-b border-ink-700 px-5 py-4">
                <div className="canvas-dots opacity-60" />
                <div className="relative">
                  <h2 className="font-display text-[18px] font-semibold tracking-[-0.015em] text-ink-100">
                    Add a Service
                  </h2>
                  <p className="mt-1 text-[12px] leading-5 text-ink-400">
                    Deploy from a Docker image or Git repository, or provision a database in one click.
                  </p>
                </div>
              </div>
              <div className="space-y-1 p-3">
                <EmptyOption
                  icon={<Box size={16} />}
                  title="Docker Image"
                  subtitle="Deploy any public image by name or tag"
                  onClick={() => setModal({ open: true, mode: 'image' })}
                />
                <EmptyOption
                  icon={<GitBranch size={16} />}
                  title="Git Repository"
                  subtitle="Build with a Dockerfile or zero-config"
                  onClick={() => setModal({ open: true, mode: 'repo' })}
                />
                {templates.map((t) => (
                  <EmptyOption
                    key={t.id}
                    icon={t.id === 'redis' ? <Zap size={16} /> : <Database size={16} />}
                    title={t.label}
                    subtitle={t.description}
                    onClick={() => addTemplate(t.id)}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Subtle canvas hint */}
        {data && data.services.length > 0 && !selected && (
          <div className="pointer-events-none absolute bottom-4 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap text-[11px] text-ink-500 lg:block">
            Drag a handle to another service to link them · Select a link and press Backspace to remove it
          </div>
        )}

      </div>

      {selected && data && (
        <Inspector
          key={selected.id}
          serviceId={selected.id}
          environmentId={data.environment.id}
          envName={data.environment.name}
          tab={inspectorTab}
          onTabChange={setInspectorTab}
          onClose={() => setSelectedId(null)}
          onChanged={() => void load()}
          onOpenLogs={(deploymentId, isActive, title) =>
            setLogs({ deploymentId, serviceId: selected.id, isActive, title })
          }
        />
      )}

      {projectSettings && data && (
        <ProjectSettings
          data={data}
          onClose={() => setProjectSettings(false)}
          onChanged={() => void load()}
          onSelectEnv={(eid) => {
            setEnvId(eid);
            setSelectedId(null);
          }}
        />
      )}

      {palette}

      <NewServiceModal
        open={modal.open}
        initialMode={modal.mode}
        projectId={id!}
        environmentId={data?.environment.id || ''}
        nextPos={nextPos}
        onClose={() => setModal((m) => ({ ...m, open: false }))}
        onCreated={(svc) => {
          void load();
          setSelectedId(svc.id);
          setToast('Service created — deployment queued.');
        }}
      />

      {logs && data && (
        <LogsModal
          deploymentId={logs.deploymentId}
          serviceId={logs.serviceId}
          environmentId={data.environment.id}
          title={logs.title}
          isActive={logs.isActive}
          onClose={() => setLogs(null)}
        />
      )}
    </div>
  );
}

function EmptyOption({
  icon,
  title,
  subtitle,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="group flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2.5 text-left transition-colors duration-150 hover:bg-ink-800"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition-colors duration-150 group-hover:border-ink-600 group-hover:text-ink-100">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-medium text-ink-100">{title}</span>
        <span className="block truncate text-[11px] text-ink-500">{subtitle}</span>
      </span>
    </button>
  );
}
