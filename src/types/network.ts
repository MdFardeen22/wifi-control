export type DeviceBand = '5GHz' | '2.4GHz' | 'LAN' | 'Unknown';
export type DeviceStatus = 'Online' | 'Blocked' | 'Paused' | 'Offline';
export type DeviceType = 'phone' | 'laptop' | 'tv' | 'console' | 'iot' | 'router' | 'unknown';
export type DataSource = 'router' | 'arp' | 'none';
export type AuthStatus = 'authenticated' | 'auth_required' | 'unreachable' | 'error' | 'unknown';
export type ConnectionBadgeState = 'connected' | 'auth_required' | 'offline';
export type FilterKey = 'ALL' | 'Online' | 'Blocked' | '2.4GHz' | '5GHz' | 'LAN';
export type TableTab = 'live' | 'offline' | 'blocklist' | 'schedules' | 'activity' | 'dns';
export type SortKey = 'name' | 'brand' | 'ip' | 'band' | 'signal' | 'status';
export type SortDir = 'asc' | 'desc';

export interface NetworkDevice {
  id: string;
  name: string;
  hostname: string | null;
  ip: string;
  mac: string;
  vendor: string;
  brand?: string;
  brandSource?: 'oui' | 'hostname' | 'unknown';
  band: DeviceBand;
  signal: number | null;
  status: DeviceStatus;
  type: DeviceType;
  isRandomizedMac?: boolean;
  isGateway?: boolean;
  source: 'router' | 'arp';
  firstSeen?: string | null;
  lastSeen: string | null;
  trusted?: boolean;
  isNew?: boolean;
  nickname?: string;
  linkRateMbps?: number | null;
  txRateMbps?: number | null;
  rxRateMbps?: number | null;
  txBytes?: number | null;
  rxBytes?: number | null;
  txPackets?: number | null;
  rxPackets?: number | null;
  connectedTime?: string | null;
  leaseRemaining?: string | null;
  wifiStandard?: string | null;
}

export interface RouterInfo {
  ip: string;
  loginPath: string;
  subnet: string;
  model: string | null;
  firmware: string | null;
  ssid: string | null;
  uptime: string | null;
}

export interface MetricsPoint {
  timestamp: string;
  total: number;
  online: number;
  blocked: number;
}

export interface SignalHistoryPoint {
  timestamp: string;
  signal: number | null;
  band: string;
}

export interface DeviceHistoryResponse {
  mac: string;
  firstSeen: string | null;
  lastSeen: string | null;
  trusted: boolean;
  nickname: string | null;
  samples: SignalHistoryPoint[];
  activities?: ActivityEvent[];
}

export interface PingResult {
  ok: boolean;
  ip: string;
  reachable: boolean;
  sent?: number;
  received?: number;
  packetLossPct?: number;
  minMs?: number | null;
  avgMs?: number | null;
  maxMs?: number | null;
  samplesMs?: number[];
  error?: string;
}

export interface DeviceSchedule {
  id: number;
  mac: string;
  label: string;
  kind: 'timed_pause' | 'daily';
  resumeAt: string | null;
  startHHMM: string | null;
  endHHMM: string | null;
  enabled: boolean;
  lastAppliedState: string | null;
  createdAt: string;
}

export interface DevicesApiResponse {
  devices: NetworkDevice[];
  offlineDevices?: NetworkDevice[];
  newDeviceMacs?: string[];
  metricsHistory?: MetricsPoint[];
  activeBlocklist?: NetworkDevice[];
  lockoutCooldownSec?: number;
  source: DataSource;
  scraperMethod: string;
  arpMethod: string | null;
  authStatus: AuthStatus;
  routerReachable: boolean;
  routerMessage: string;
  routerInfo: RouterInfo;
  lastScan: string;
  warnings: string[];
  error: string | null;
}

export interface BackendCapabilities {
  scapyInstalled: boolean;
  playwrightInstalled: boolean;
  macLookupInstalled: boolean;
}

export interface HealthApiResponse {
  status: string;
  timestamp: string;
  lastScan: string | null;
  lastSource: DataSource;
  lastArpMethod: string | null;
  lastDeviceCount: number;
  authStatus: AuthStatus;
  routerReachable: boolean;
  lastMessage: string;
  credentialsConfigured: boolean;
  pinEnabled?: boolean;
  lockoutCooldownSec?: number;
  routerIp: string;
  loginPath: string;
  subnet: string;
  capabilities: BackendCapabilities;
}

export interface PublicRouterConfig {
  routerIp: string;
  loginPath: string;
  username: string;
  subnet: string;
  timeout: number;
  playwrightEnabled: boolean;
  passwordConfigured: boolean;
}

export interface UpdateRouterConfigPayload {
  routerIp: string;
  loginPath: string;
  username: string;
  password?: string;
  clearPassword?: boolean;
  subnet: string;
  timeout: number;
  playwrightEnabled: boolean;
  testConnection?: boolean;
}

export interface UpdateConfigResponse {
  ok: boolean;
  storage: string;
  message: string;
  config: PublicRouterConfig;
  testResult: {
    authStatus: AuthStatus;
    routerReachable: boolean;
    method: string;
    deviceCount: number;
    message: string;
    warnings: string[];
  } | null;
  error?: string;
}

export interface DetectedRouterForm {
  page: string;
  action: string;
  method: string;
  fields: string[];
}

export interface BlockActionResponse {
  ok: boolean;
  appliedOnRouter: boolean;
  requiresManualFields: boolean;
  mac: string;
  action: 'block' | 'unblock' | 'pause' | 'resume';
  detectedForms?: DetectedRouterForm[];
  message: string;
  error?: string;
}

export interface BulkActionResponse {
  ok: boolean;
  appliedCount: number;
  total: number;
  results: { mac: string; appliedOnRouter: boolean; message?: string }[];
  error?: string;
}

export interface BackupPayload {
  version: number;
  exportedAt?: string;
  nicknames: Record<string, string>;
  trustedMacs: string[];
  dailySchedules: {
    mac: string;
    label: string;
    startHHMM: string;
    endHHMM: string;
    enabled: boolean;
  }[];
}

export type ActivityType = 'join' | 'leave' | 'change' | 'action' | 'warning' | 'error' | 'system';

export interface ActivityEvent {
  id: string;
  type: ActivityType;
  title: string;
  detail?: string;
  mac?: string | null;
  deviceName?: string | null;
  timestamp: string;
}

export interface WifiBandSettings {
  band: string;
  page: string;
  ssid: string | null;
  password: string | null;
  passwordReadable: boolean;
  security: string | null;
  canUpdate: boolean;
  hasSsidField: boolean;
  hasPasswordField: boolean;
  formAction: string | null;
}

export interface WifiSettingsResponse {
  ok: boolean;
  authStatus: AuthStatus;
  routerReachable: boolean;
  bands: WifiBandSettings[];
  warnings: string[];
  message: string;
}

export interface WifiUpdatePayload {
  ssid?: string;
  password?: string;
  band?: 'all' | '2.4GHz' | '5GHz';
}

export interface WifiUpdateResponse {
  ok: boolean;
  appliedOnRouter: boolean;
  requiresManualFields?: boolean;
  bands?: { band: string; page?: string; verified: boolean; error?: string }[];
  message: string;
  error?: string;
}

export interface SpeedTestResult {
  ok: boolean;
  downloadMbps: number | null;
  uploadMbps: number | null;
  pingMs: number | null;
  server: string;
  measuredAt: string;
}

export interface SpeedTestResponse {
  ok: boolean;
  result: SpeedTestResult | null;
  running: boolean;
  error?: string;
}

export type DnsProvider = 'none' | 'adguard' | 'pihole';

export interface PublicDnsConfig {
  provider: DnsProvider;
  url: string;
  username: string;
  passwordConfigured: boolean;
  timeout: number;
}

export interface UpdateDnsConfigPayload {
  provider: DnsProvider;
  url: string;
  username?: string;
  password?: string;
  clearPassword?: boolean;
  timeout?: number;
  testConnection?: boolean;
}

export interface UpdateDnsConfigResponse {
  ok: boolean;
  config: PublicDnsConfig;
  testResult?: { ok: boolean; message: string } | null;
  message: string;
  error?: string;
}

export interface DnsQueryItem {
  id: string;
  timestamp: string;
  clientIp: string;
  domain: string;
  type: string;
  blocked: boolean;
  status: string;
  elapsedMs: number | null;
  provider: string;
}

export interface DnsTopDomain {
  domain: string;
  count: number;
  blockedCount: number;
}

export interface DnsQueriesResponse {
  ok: boolean;
  configured: boolean;
  provider: DnsProvider;
  queries: DnsQueryItem[];
  topDomains: DnsTopDomain[];
  count?: number;
  message?: string;
  error?: string;
}

export interface ToastItem {
  id: string;
  type: 'success' | 'warning' | 'error' | 'info';
  title?: string;
  message: string;
  durationMs?: number;
  createdAt?: number;
}
