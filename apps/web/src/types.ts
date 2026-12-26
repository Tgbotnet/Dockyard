export interface Environment {
  id: string;
  project_id: string;
  name: string;
  is_default: boolean;
}

export interface Project {
  id: string;
  name: string;
  created_at: string;
  service_count?: number;
  environment_count?: number;
  environments?: Environment[];
  defaultEnvironment?: Environment;
  status?: string;
}

export interface Deployment {
  id: string;
  service_id: string;
  environment_id: string;
  status: string;
  image_tag?: string | null;
  container_id?: string | null;
  container_name?: string | null;
  commit_sha?: string | null;
  commit_message?: string | null;
  error?: string | null;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
}

export interface Domain {
  id: string;
  service_id: string;
  host: string;
  is_generated: boolean;
}

export interface Volume {
  id: string;
  service_id: string;
  name: string;
  docker_name?: string;
  mount_path: string;
}

export interface Service {
  id: string;
  project_id: string;
  name: string;
  source_type: 'repo' | 'image';
  repo_url?: string | null;
  branch?: string | null;
  dockerfile_path?: string | null;
  image?: string | null;
  start_command?: string | null;
  build_command?: string | null;
  port?: number | null;
  healthcheck_path: string;
  check_type: 'http' | 'tcp' | 'none';
  cpu_limit?: string | number | null;
  memory_limit?: number | null;
  public_networking: boolean;
  auto_deploy: boolean;
  webhook_secret?: string | null;
  host_port?: number | null;
  pos_x: number;
  pos_y: number;
  // canvas-computed
  status?: string;
  latestDeployment?: Deployment | null;
  domains?: Domain[];
  volumes?: Volume[];
  internalUrl?: string;
}

export interface Edge {
  id: string;
  source_service_id: string;
  target_service_id: string;
}

export interface CanvasData {
  project: Project;
  environments: Environment[];
  environment: Environment;
  baseDomain: string;
  proxyPort: string;
  publicHost: string;
  services: Service[];
  edges: Edge[];
}

export interface ServiceDetail extends Service {
  environmentId: string;
  hasWebhookSecret?: boolean;
  domains: Domain[];
  volumes: Volume[];
  deployments: Deployment[];
  host: string;
  proxyPort: string;
  activeDeployment?: Deployment | null;
  lastGoodImage?: string | null;
}

export interface TemplateInfo {
  id: string;
  label: string;
  description: string;
  image: string;
  port: number;
}
