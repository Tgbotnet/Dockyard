import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Background,
  BackgroundVariant,
  Connection,
  Controls,
  Edge,
  Handle,
  MarkerType,
  Node,
  Position,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Box,
  CheckCircle2,
  ChevronDown,
  Circle,
  Command,
  Database,
  GitBranch,
  Globe,
  Loader2,
  Moon,
  Plus,
  Search,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import { api, statusStyle, timeAgo } from '../api';
import type { CanvasData, Service, TemplateInfo } from '../types';
import Inspector from '../components/Inspector';
import LogsModal from '../components/LogsModal';
import CommandPalette from '../components/CommandPalette';
import NewServiceModal from '../components/NewServiceModal';
import Logo from '../components/Logo';
import { internalHostname } from '@railclone/shared';

const EDGE_COLOR = '#3d3a4b';

function edgeStyle() {
  return {
    stroke: EDGE_COLOR,
    strokeWidth: 1.5,
    strokeDasharray: '5 5',
  };
}

function ServiceNode({ data, selected }: { data: any; selected?: boolean }) {
  const svc: Service = data.service;
  const st = statusStyle(svc.status);
  const isDb = svc.check_type === 'tcp';
  const Icon = isDb ? Database : svc.source_type === 'repo' ? GitBranch : Globe;
  const dep = svc.latestDeployment;
  const when = dep?.finished_at || dep?.started_at || dep?.created_at || null;
  const sourceLabel =
    svc.source_type === 'repo'
      ? (svc.repo_url || '').includes('github')
        ? 'GitHub'
        : 'Git'
      : 'Docker Image';

  const status = svc.status || 'idle';
  const StatusIcon =
    status === 'active'
      ? CheckCircle2
      : status === 'building' || status === 'deploying' || status === 'queued'
        ? Loader2
        : status === 'failed' || status === 'crashed'
          ? XCircle
          : status === 'stopped'
            ? Moon
            : Circle;

  const footerText =
    status === 'active'
      ? `${timeAgo(when)} via ${sourceLabel}`
      : status === 'building'
        ? 'Building…'
        : status === 'deploying'
          ? 'Deploying…'
          : status === 'queued'
            ? 'Queued for deploy'
            : status === 'failed' || status === 'crashed'
              ? `Deployment ${status}`
              : status === 'stopped'
                ? `Stopped ${when ? timeAgo(when) : ''}`.trim()
                : 'Not deployed yet';

  const subline =
    svc.public_networking && svc.domains?.[0]?.host
      ? svc.domains[0].host
      : svc.check_type === 'tcp' && svc.host_port
        ? `:${svc.host_port}`
        : internalHostname(svc.name);

  return (
    <div
      title={svc.source_type === 'repo' ? svc.repo_url || '' : svc.image || ''}
      className={`w-[268px] rounded-[10px] border bg-ink-850 px-4 py-3.5 shadow-[0_8px_24px_rgba(0,0,0,0.25)] transition-colors ${
        selected
          ? 'border-brand-400 shadow-[0_0_0_1px_#a667e4,0_8px_24px_rgba(0,0,0,0.35)]'
          : 'border-ink-700 hover:border-ink-600'
      }`}
    >
      <Handle type="target" position={Position.Left} />
      <div className="flex items-center gap-2.5">
        <div
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-ink-700 bg-ink-900 ${
            isDb ? 'text-info-300' : svc.source_type === 'repo' ? 'text-brand-300' : 'text-ok-400'
          }`}
        >
          <Icon size={15} />
        </div>
        <div className="min-w-0 flex-1 truncate text-[14px] font-semibold leading-5 text-ink-100">
          {svc.name}
        </div>
      </div>

      <div className="mt-1.5 truncate text-[12px] leading-4 text-ink-400">{subline}</div>

      <div className={`mt-3.5 flex items-center gap-1.5 text-[12px] leading-4 ${st.text}`}>
        <StatusIcon
          size={14}
          className={
            status === 'building' || status === 'deploying' || status === 'queued'
              ? 'spin-slow shrink-0'
              : 'shrink-0'
          }
        />
        <span className="truncate">{footerText}</span>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { service: ServiceNode };

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [envId, setEnvId] = useState<string | undefined>(undefined);
  const [data, setData] = useState<CanvasData | null>(null);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [modal, setModal] = useState<{ open: boolean; mode: 'image' | 'repo' }>({ open: false, mode: 'image' });
  const [logs, setLogs] = useState<{ deploymentId: string; serviceId: string; isActive: boolean; title: string } | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [toast, setToast] = useState('');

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

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // Canvas nodes/edges derived from server data (positions preserved while dragging).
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
    setEdges(
      data.edges.map((e) => ({
        id: e.id,
        source: e.source_service_id,
        target: e.target_service_id,
        type: 'default',
        style: edgeStyle(),
        markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_COLOR, width: 14, height: 14 },
      }))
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
              type: 'default',
              style: edgeStyle(),
              markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_COLOR, width: 14, height: 14 },
            },
            eds
          )
        );
      } catch (err: any) {
        setToast(err.message);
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
    return { x: 80 + (count % cols) * 310, y: 70 + Math.floor(count / cols) * 180 };
  }, [data?.services.length]);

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
      setToast(err.message);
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
      setToast(err.message);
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
      setToast(err.message);
    }
  }

  const selected = useMemo(
    () => data?.services.find((s) => s.id === selectedId) || null,
    [data, selectedId]
  );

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
      <header className="z-20 flex h-[52px] shrink-0 items-center justify-between gap-4 border-b border-ink-800 bg-ink-950 px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            onClick={() => navigate('/')}
            className="flex items-center gap-2 rounded-md px-1.5 py-1.5 transition-colors hover:bg-ink-800"
            title="All projects"
          >
            <Logo size={26} />
            <span className="hidden truncate text-[13px] font-semibold text-ink-100 sm:block">
              {data?.project.name || 'Project'}
            </span>
          </button>
          <span className="mx-1 h-5 w-px bg-ink-800" />

          <div className="relative flex items-center">
            <select
              value={data?.environment.id || ''}
              onChange={(e) => {
                setEnvId(e.target.value);
                setSelectedId(null);
              }}
              className="h-8 cursor-pointer appearance-none rounded-md bg-transparent pl-2 pr-7 text-[13px] font-medium text-ink-200 transition-colors hover:bg-ink-800 focus:bg-ink-800"
              title="Environment"
            >
              {(data?.environments || []).map((env) => (
                <option key={env.id} value={env.id} className="bg-ink-850 text-ink-100">
                  {env.name}
                </option>
              ))}
            </select>
            <ChevronDown size={14} className="pointer-events-none absolute right-2 text-ink-500" />
          </div>

          <button
            onClick={createEnv}
            className="flex h-8 items-center gap-1 rounded-md px-2 text-[12px] text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
            title="New environment"
          >
            <Plus size={13} /> Env
          </button>
          {data && !data.environment.is_default && (
            <button
              onClick={deleteEnv}
              className="rounded-md p-1.5 text-ink-500 transition-colors hover:bg-err-950 hover:text-err-300"
              title="Delete environment"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setPaletteOpen(true)}
            className="hidden h-8 items-center gap-1.5 rounded-md border border-ink-700 px-2.5 text-[12px] text-ink-400 transition-colors hover:border-ink-600 hover:text-ink-100 sm:flex"
            title="Command palette"
          >
            <Search size={13} />
            <span>Quick actions</span>
            <span className="ml-1 flex items-center gap-0.5 text-[10px] text-ink-500">
              <Command size={10} /> K
            </span>
          </button>
          <button
            onClick={() => setModal({ open: true, mode: 'image' })}
            className="flex h-8 items-center gap-1.5 rounded-md border border-brand-200 bg-brand-50 px-3 text-[13px] font-medium text-brand-300 transition-colors hover:bg-brand-100"
          >
            <Plus size={14} /> New
          </button>
        </div>
      </header>

      {/* Canvas */}
      <div className="canvas-surface relative flex-1">
        {error && (
          <div className="absolute inset-x-0 top-4 z-20 mx-auto w-fit rounded-md border border-err-400/30 bg-err-950 px-3.5 py-2 text-[12px] text-err-300">
            {error}
          </div>
        )}
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onEdgesDelete={onEdgesDelete}
          onConnect={onConnect}
          onNodeDragStop={onNodeDragStop}
          onNodeClick={(_e, node) => setSelectedId(node.id)}
          onPaneClick={() => setSelectedId(null)}
          fitView
          fitViewOptions={{ padding: 0.35, maxZoom: 1.05 }}
          minZoom={0.3}
          maxZoom={1.6}
          proOptions={{ hideAttribution: true }}
          deleteKeyCode={['Backspace', 'Delete']}
          className="!bg-transparent"
          colorMode="dark"
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#2a2735" />
          <Controls position="top-left" showInteractive={false} />
        </ReactFlow>

        {/* Environment chip */}
        {data && (
          <div className="pointer-events-none absolute right-4 top-4 z-10 flex items-center gap-2 rounded-md border border-ink-800 bg-ink-950/70 px-2.5 py-1.5 text-[11px] text-ink-400 backdrop-blur">
            <span className="h-1.5 w-1.5 rounded-full bg-ok-400" />
            <span className="font-medium text-ink-200">{data.environment.name}</span>
            <span className="text-ink-600">·</span>
            <span className="font-mono text-[10px]">*.railway.internal</span>
          </div>
        )}

        {/* Empty state */}
        {data && data.services.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="pointer-events-auto w-full max-w-[420px] rounded-xl border border-ink-700 bg-ink-850 p-5 shadow-[0_24px_60px_rgba(0,0,0,0.45)]">
              <h2 className="text-[15px] font-semibold text-ink-100">Add a service</h2>
              <p className="mt-1 text-[12px] leading-5 text-ink-400">
                Deploy from a Docker image or Git repository, or provision a database in one click.
              </p>
              <div className="mt-4 space-y-1">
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
        {data && data.services.length > 0 && (
          <div className="pointer-events-none absolute bottom-4 left-4 z-10 text-[11px] text-ink-500">
            Drag a handle to another service to link them · Select a link and press Backspace to remove it ·{' '}
            <span className="text-ink-400">Ctrl/Cmd + K</span> for quick actions
          </div>
        )}

        {toast && (
          <div className="absolute bottom-6 left-1/2 z-30 -translate-x-1/2 rounded-md border border-ink-700 bg-ink-850 px-4 py-2 text-[12px] text-ink-100 shadow-xl">
            {toast}
          </div>
        )}
      </div>

      {selected && data && (
        <Inspector
          key={selected.id}
          serviceId={selected.id}
          environmentId={data.environment.id}
          envName={data.environment.name}
          onClose={() => setSelectedId(null)}
          onChanged={() => void load()}
          onOpenLogs={(deploymentId, isActive, title) =>
            setLogs({ deploymentId, serviceId: selected.id, isActive, title })
          }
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
      className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors hover:bg-ink-800"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-ink-700 bg-ink-900 text-ink-300">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-medium text-ink-100">{title}</span>
        <span className="block truncate text-[11px] text-ink-500">{subtitle}</span>
      </span>
    </button>
  );
}
