export interface Environment {
  id: string;
  project_id: string;
  name: string;
  is_default: boolean;
}

export interface ProjectServicePreview {
  id: string;
  name: string;
  source_type: 'repo' | 'image';
  check_type: 'http' | 'tcp' | 'none';
  image?: string | null;
  status: string;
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
  activeCount?: number;
  failedCount?: number;
  buildingCount?: number;
  servicesPreview?: ProjectServicePreview[];
}

export interface Deployment {
  id: string;
  service_id: string;
  service_name?: string;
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

export interface DnsInstructions {
  mode: 'tunnel' | 'direct';
  cnameName: string;
  cnameTarget: string | null;
  originUrl: string;
  servicePort?: number | null;
  txtName: string;
  txtValue: string;
}

export interface Domain {
  id: string;
  service_id: string;
  host: string;
  is_generated: boolean;
  last_verified_at?: string | null;
  last_verify_status?: string | null;
  cf_synced?: boolean;
  cf_zone_id?: string | null;
  cf_record_id?: string | null;
  cf_sync_error?: string | null;
  cf_synced_at?: string | null;
  dnsInstructions?: DnsInstructions;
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
  restart_policy?: 'unless-stopped' | 'always' | 'on-failure' | 'no';
  cpu_limit?: string | number | null;
  memory_limit?: number | null;
  public_networking: boolean;
  auto_deploy: boolean;
  hasWebhookSecret?: boolean;
  git_username?: string | null;
  hasGitToken?: boolean;
  registry_server?: string | null;
  registry_username?: string | null;
  hasRegistryPassword?: boolean;
  host_port?: number | null;
  pos_x: number;
  pos_y: number;
  updated_at?: string;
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
  recentDeployments?: Deployment[];
}

export interface ServiceDetail extends Service {
  environmentId: string;
  hasWebhookSecret?: boolean;
  git_username?: string | null;
  hasGitToken?: boolean;
  registry_server?: string | null;
  registry_username?: string | null;
  hasRegistryPassword?: boolean;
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
  category?: 'database' | 'app' | 'tool' | 'monitoring';
  description: string;
  image: string;
  port: number;
  mountPath?: string | null;
  envKeys?: string[];
  publicNetworking?: boolean;
  inUse?: number;
}
