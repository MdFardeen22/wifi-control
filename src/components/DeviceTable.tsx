import { useMemo, useState, type RefObject } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Download,
  Info,
  Loader2,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Search,
  ShieldBan,
  ShieldCheck,
  Star,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ActivityEvent,
  ActivityType,
  AuthStatus,
  DataSource,
  DeviceSchedule,
  FilterKey,
  NetworkDevice,
  SortDir,
  SortKey,
  TableTab,
  ToastItem,
} from '../types/network';
import { DeviceIcon } from './DeviceIcon';
import { SignalBars } from './SignalBars';
import { DeviceTableSkeleton } from './Skeletons';

interface DeviceTableProps {
  devices: NetworkDevice[];
  offlineDevices: NetworkDevice[];
  activeBlocklist: NetworkDevice[];
  schedules: DeviceSchedule[];
  activities: ActivityEvent[];
  source: DataSource;
  arpMethod: string | null;
  authStatus: AuthStatus;
  backendOnline: boolean | null;
  hasCompletedFirstScan: boolean;
  isScanning: boolean;
  lastScan: string | null;
  error: string | null;
  routerMessage: string;
  warnings: string[];
  actionPendingMac: string | null;
  searchInputRef?: RefObject<HTMLInputElement>;
  onUpdateNickname: (mac: string, nickname: string) => void;
  onToggleTrusted: (mac: string, trusted: boolean) => void;
  onToggleBlock: (device: NetworkDevice, action: 'block' | 'unblock' | 'pause' | 'resume') => void;
  onBulkAction: (macs: string[], action: 'block' | 'unblock' | 'pause' | 'resume') => void;
  onDeleteSchedule: (id: number) => void;
  onClearActivities: () => void;
  onExportActivities?: (events: ActivityEvent[]) => void;
  onOpenDetails: (device: NetworkDevice) => void;
  onExportCsv: (devices: NetworkDevice[]) => void;
  onOpenSettings: () => void;
  onRetryScan: () => void;
  onNotify?: (
    message: string,
    type?: ToastItem['type'],
    title?: string,
    durationMs?: number
  ) => void;
}

const FILTER_OPTIONS: { key: FilterKey; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'Online', label: 'Online' },
  { key: 'Blocked', label: 'Blocked' },
  { key: '2.4GHz', label: '2.4G' },
  { key: '5GHz', label: '5G' },
  { key: 'LAN', label: 'LAN' },
];

const BAND_COLOR: Record<NetworkDevice['band'], string> = {
  '5GHz': 'text-[#0066cc] dark:text-[#2997ff]',
  '2.4GHz': 'text-[#1d1d1f] dark:text-white',
  LAN: 'text-[#333333] dark:text-[#cccccc]',
  Unknown: 'text-[#7a7a7a] dark:text-[#cccccc]/60',
};

const BAND_ORDER: Record<NetworkDevice['band'], number> = {
  '5GHz': 1,
  '2.4GHz': 2,
  LAN: 3,
  Unknown: 4,
};

function ipToNumber(ip: string): number {
  const parts = ip.split('.');
  if (parts.length !== 4) return Number.MAX_SAFE_INTEGER;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return Number.MAX_SAFE_INTEGER;
  return ((nums[0] * 256 + nums[1]) * 256 + nums[2]) * 256 + nums[3];
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatRemaining(resumeAt: string | null): string {
  if (!resumeAt) return '—';
  const diffSec = Math.max(0, Math.round((new Date(resumeAt).getTime() - Date.now()) / 1000));
  if (diffSec <= 0) return 'Ending';
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function brandLabel(device: NetworkDevice): string {
  if (device.brand && device.brand !== 'Unknown') return device.brand;
  if (device.vendor === 'Private / Randomized MAC' || device.vendor === 'Unknown Vendor') return '—';
  return device.vendor;
}

function SortCaret({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return null;
  return dir === 'asc' ? (
    <ArrowUp className="w-3 h-3 text-[#0066cc] dark:text-[#2997ff]" />
  ) : (
    <ArrowDown className="w-3 h-3 text-[#0066cc] dark:text-[#2997ff]" />
  );
}

export function DeviceTable({
  devices,
  offlineDevices,
  activeBlocklist,
  schedules,
  activities,
  source,
  authStatus,
  backendOnline,
  hasCompletedFirstScan,
  isScanning,
  lastScan,
  error,
  routerMessage,
  warnings,
  actionPendingMac,
  searchInputRef,
  onUpdateNickname,
  onToggleTrusted,
  onToggleBlock,
  onBulkAction,
  onDeleteSchedule,
  onClearActivities,
  onExportActivities,
  onOpenDetails,
  onExportCsv,
  onOpenSettings,
  onRetryScan,
  onNotify,
}: DeviceTableProps) {
  const [activeTab, setActiveTab] = useState<TableTab>('live');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterKey>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('ip');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [selectedMacs, setSelectedMacs] = useState<Set<string>>(new Set());
  const [editingMac, setEditingMac] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedCell, setCopiedCell] = useState<string | null>(null);
  const [activityTypeFilter, setActivityTypeFilter] = useState<'all' | ActivityType>('all');
  const [activityDeviceFilter, setActivityDeviceFilter] = useState<string>('ALL');
  const [activitySearch, setActivitySearch] = useState('');

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const deviceDirectory = useMemo(() => {
    const map = new Map<string, { mac: string; label: string; device?: NetworkDevice }>();
    for (const d of devices) {
      map.set(d.mac.toUpperCase(), {
        mac: d.mac.toUpperCase(),
        label: d.nickname || d.name,
        device: d,
      });
    }
    for (const d of offlineDevices) {
      const k = d.mac.toUpperCase();
      if (!map.has(k)) {
        map.set(k, { mac: k, label: `${d.nickname || d.name} (offline)`, device: d });
      }
    }
    for (const ev of activities) {
      if (ev.mac) {
        const k = ev.mac.toUpperCase();
        if (!map.has(k)) {
          map.set(k, { mac: k, label: ev.deviceName || k });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [activities, devices, offlineDevices]);

  const deviceByMac = useMemo(() => {
    const map = new Map<string, NetworkDevice>();
    for (const d of offlineDevices) map.set(d.mac.toUpperCase(), d);
    for (const d of devices) map.set(d.mac.toUpperCase(), d);
    return map;
  }, [devices, offlineDevices]);

  const filteredActivities = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return activities.filter((ev) => {
      if (activityTypeFilter !== 'all' && ev.type !== activityTypeFilter) return false;
      if (activityDeviceFilter !== 'ALL' && (ev.mac || '').toUpperCase() !== activityDeviceFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (ev.title || '').toLowerCase().includes(q) ||
        (ev.detail || '').toLowerCase().includes(q) ||
        (ev.deviceName || '').toLowerCase().includes(q) ||
        (ev.mac || '').toLowerCase().includes(q)
      );
    });
  }, [activities, activityDeviceFilter, activitySearch, activityTypeFilter]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const filteredDevices = useMemo(() => {
    const filtered = devices.filter((d) => {
      const displayName = (d.nickname || d.name || '').toLowerCase();
      const matchesSearch =
        !normalizedQuery ||
        displayName.includes(normalizedQuery) ||
        (d.hostname || '').toLowerCase().includes(normalizedQuery) ||
        (d.brand || '').toLowerCase().includes(normalizedQuery) ||
        d.ip.toLowerCase().includes(normalizedQuery) ||
        d.mac.toLowerCase().includes(normalizedQuery) ||
        d.vendor.toLowerCase().includes(normalizedQuery);
      if (!matchesSearch) return false;
      switch (activeFilter) {
        case 'Online':
          return d.status === 'Online';
        case 'Blocked':
          return d.status === 'Blocked' || d.status === 'Paused';
        case '2.4GHz':
        case '5GHz':
        case 'LAN':
          return d.band === activeFilter;
        default:
          return true;
      }
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case 'name':
          return (a.nickname || a.name).localeCompare(b.nickname || b.name) * dir;
        case 'brand':
          return brandLabel(a).localeCompare(brandLabel(b)) * dir;
        case 'ip':
          return (ipToNumber(a.ip) - ipToNumber(b.ip)) * dir;
        case 'band':
          return (BAND_ORDER[a.band] - BAND_ORDER[b.band]) * dir;
        case 'signal':
          return ((a.signal ?? -999) - (b.signal ?? -999)) * dir;
        case 'status':
          return a.status.localeCompare(b.status) * dir;
      }
    });
  }, [activeFilter, devices, normalizedQuery, sortDir, sortKey]);

  const selectableVisible = useMemo(
    () => filteredDevices.filter((d) => !d.isGateway),
    [filteredDevices]
  );
  const allVisibleSelected =
    selectableVisible.length > 0 && selectableVisible.every((d) => selectedMacs.has(d.mac));

  const toggleSelectAll = () => {
    setSelectedMacs(allVisibleSelected ? new Set() : new Set(selectableVisible.map((d) => d.mac)));
  };

  const toggleSelectOne = (mac: string) => {
    setSelectedMacs((prev) => {
      const next = new Set(prev);
      if (next.has(mac)) next.delete(mac);
      else next.add(mac);
      return next;
    });
  };

  const startEditing = (device: NetworkDevice) => {
    setEditingMac(device.mac);
    setEditDraft(device.nickname || device.name);
  };

  const commitEdit = (device: NetworkDevice) => {
    onUpdateNickname(device.mac, editDraft === device.name ? '' : editDraft);
    setEditingMac(null);
    setEditDraft('');
  };

  const cancelEdit = () => {
    setEditingMac(null);
    setEditDraft('');
  };

  const copyStartCommand = async () => {
    try {
      await navigator.clipboard.writeText('python3 backend/app.py');
      setCopiedCmd(true);
      onNotify?.('"python3 backend/app.py" copied.', 'success', 'Command copied', 2600);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      onNotify?.('Could not copy command.', 'error', 'Copy failed');
    }
  };

  const copyField = async (key: string, label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedCell(key);
      onNotify?.(`${label} (${value}) copied.`, 'success', `${label} copied`, 2200);
      window.setTimeout(() => setCopiedCell(null), 1200);
    } catch {
      onNotify?.(`Could not copy ${label.toLowerCase()}.`, 'error', 'Copy failed');
    }
  };

  const handleBlockClick = (device: NetworkDevice) => {
    const displayName = device.nickname || device.name;
    const isBlocked = device.status === 'Blocked';
    if (!isBlocked && device.type === 'laptop') {
      const ok = window.confirm(
        `Block "${displayName}" (${device.mac}) on Wi-Fi? If this is your current laptop, it will disconnect.`
      );
      if (!ok) return;
    }
    onToggleBlock(device, isBlocked ? 'unblock' : 'block');
  };

  const handlePauseClick = (device: NetworkDevice) => {
    const displayName = device.nickname || device.name;
    const isBlocked = device.status === 'Blocked';
    const isPaused = device.status === 'Paused';
    if (!isBlocked && !isPaused && device.type === 'laptop') {
      const ok = window.confirm(`Pause Wi-Fi access for "${displayName}" (${device.mac})?`);
      if (!ok) return;
    }
    onToggleBlock(device, isBlocked || isPaused ? 'resume' : 'pause');
  };

  const showFullSkeleton =
    (!hasCompletedFirstScan && isScanning) ||
    (isScanning && devices.length === 0 && backendOnline !== false);

  const showRescanBar = hasCompletedFirstScan && isScanning && devices.length > 0;

  const tabs: { key: TableTab; label: string; count: number }[] = [
    { key: 'live', label: 'Live', count: devices.length },
    { key: 'offline', label: 'Offline', count: offlineDevices.length },
    { key: 'blocklist', label: 'Blocked', count: activeBlocklist.length },
    { key: 'schedules', label: 'Schedules', count: schedules.length },
    { key: 'activity', label: 'Activity', count: activities.length },
  ];

  const selectedList = Array.from(selectedMacs);

  return (
    <section className="apple-card overflow-hidden flex flex-col">
      {/* Underline Tabs + Export */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-6 border-b border-[#e0e0e0] dark:border-white/[0.1]">
        <div className="flex items-center gap-6 overflow-x-auto">
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`py-4 text-[14px] tracking-[-0.224px] border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#0066cc] dark:border-[#2997ff] text-[#1d1d1f] dark:text-white font-semibold'
                    : 'border-transparent text-[#7a7a7a] dark:text-[#cccccc]/75 hover:text-[#1d1d1f] dark:hover:text-white font-normal'
                }`}
              >
                {tab.label}
                {tab.count > 0 && (
                  <span className="ml-1.5 text-[12px] font-mono tabular-nums text-[#7a7a7a] dark:text-[#cccccc]/60 font-normal">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            if (activeTab === 'activity') {
              onExportActivities?.(filteredActivities);
            } else {
              onExportCsv(activeTab === 'offline' ? offlineDevices : filteredDevices);
            }
          }}
          disabled={
            activeTab === 'activity'
              ? filteredActivities.length === 0 || !onExportActivities
              : activeTab === 'offline'
                ? offlineDevices.length === 0
                : filteredDevices.length === 0
          }
          className="inline-flex items-center gap-1.5 text-[12px] apple-link disabled:opacity-35 py-2"
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </button>
      </div>

      {/* Subtle ARP notice */}
      {activeTab === 'live' && backendOnline && source === 'arp' && devices.length > 0 && (
        <div className="px-6 py-2.5 bg-[#f5f5f7] dark:bg-[#252527] border-b border-[#e0e0e0] dark:border-white/[0.08] flex items-center justify-between gap-3 text-[12px] text-[#333333] dark:text-[#cccccc]">
          <span className="truncate">
            Using local ARP discovery — sign in to your router for bands and signal strength.
          </span>
          <button type="button" onClick={onOpenSettings} className="apple-link shrink-0 font-semibold">
            Sign in
          </button>
        </div>
      )}

      {/* Pill Search Input + Configurator Option Chip Filters */}
      {activeTab === 'live' && (
        <div className="border-b border-[#e0e0e0] dark:border-white/[0.1]">
          <div className="px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 text-[#7a7a7a] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search devices… ( / )"
                className="apple-search-input w-full pl-10 pr-9 text-[14px]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {FILTER_OPTIONS.map((opt) => {
                const active = activeFilter === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setActiveFilter(opt.key)}
                    className={`px-4 py-1.5 rounded-full text-[13px] tracking-[-0.224px] bg-white dark:bg-[#252527] text-[#1d1d1f] dark:text-white transition-transform active:scale-[0.95] ${
                      active
                        ? 'border-2 border-[#0071e3] dark:border-[#2997ff] font-semibold'
                        : 'border border-[#e0e0e0] dark:border-white/[0.14] font-normal'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <AnimatePresence initial={false}>
            {selectedList.length > 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden bg-[#272729] text-white"
              >
                <div className="px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <span>{selectedList.length} selected</span>
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => {
                        onBulkAction(selectedList, 'block');
                        setSelectedMacs(new Set());
                      }}
                      className="text-[#2997ff] hover:underline"
                    >
                      Block
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onBulkAction(selectedList, 'unblock');
                        setSelectedMacs(new Set());
                      }}
                      className="hover:underline"
                    >
                      Unblock
                    </button>
                    <button
                      type="button"
                      onClick={() => onExportCsv(devices.filter((d) => selectedMacs.has(d.mac)))}
                      className="hover:underline"
                    >
                      Export CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedMacs(new Set())}
                      className="text-[#cccccc] hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Subtle Scanning Line */}
      <div className="relative h-0">
        {activeTab === 'live' && showRescanBar && (
          <div className="scan-shimmer-bar absolute top-0 left-0 right-0 h-[1.5px] z-10" />
        )}
      </div>

      {/* TAB: OFFLINE */}
      {activeTab === 'offline' ? (
        offlineDevices.length === 0 ? (
          <div className="px-6 py-16 text-center text-[14px] text-[#7a7a7a] dark:text-[#cccccc]/70">
            No offline devices recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse min-w-[680px]">
              <thead>
                <tr className="border-b border-[#e0e0e0] dark:border-white/[0.1] text-[12px] font-semibold tracking-[-0.12px] text-[#7a7a7a] dark:text-[#cccccc]">
                  <th className="py-3.5 px-6">Device</th>
                  <th className="py-3.5 px-3">Brand</th>
                  <th className="py-3.5 px-3">Last IP / MAC</th>
                  <th className="py-3.5 px-3">First Seen</th>
                  <th className="py-3.5 px-3">Last Seen</th>
                  <th className="py-3.5 px-6 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0] dark:divide-white/[0.06] text-[14px]">
                {offlineDevices.map((dev) => (
                  <tr key={dev.mac} className="hover:bg-[#f5f5f7] dark:hover:bg-[#2a2a2c] transition-colors">
                    <td className="py-4 px-6 font-semibold text-[#1d1d1f] dark:text-white">
                      {dev.nickname || dev.name}
                    </td>
                    <td className="py-4 px-3 text-[#333333] dark:text-[#cccccc]">{brandLabel(dev)}</td>
                    <td className="py-4 px-3 font-mono text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/80">
                      {dev.ip} · {dev.mac}
                    </td>
                    <td className="py-4 px-3 font-mono text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70">
                      {formatDateTime(dev.firstSeen)}
                    </td>
                    <td className="py-4 px-3 font-mono text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70">
                      {formatDateTime(dev.lastSeen)}
                    </td>
                    <td className="py-4 px-6 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onToggleTrusted(dev.mac, !dev.trusted)}
                        aria-label={dev.trusted ? 'Remove trust' : 'Mark trusted'}
                        className="p-1.5 text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff] transition-colors"
                      >
                        <Star className={`w-3.5 h-3.5 ${dev.trusted ? 'text-[#0066cc] dark:text-[#2997ff] fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenDetails(dev)}
                        aria-label="Details"
                        className="p-1.5 text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white transition-colors ml-1"
                      >
                        <Info className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : activeTab === 'blocklist' ? (
        activeBlocklist.length === 0 ? (
          <div className="px-6 py-16 text-center text-[14px] text-[#7a7a7a] dark:text-[#cccccc]/70">
            No blocked devices.
          </div>
        ) : (
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse min-w-[600px]">
              <thead>
                <tr className="border-b border-[#e0e0e0] dark:border-white/[0.1] text-[12px] font-semibold tracking-[-0.12px] text-[#7a7a7a] dark:text-[#cccccc]">
                  <th className="py-3.5 px-6">Device</th>
                  <th className="py-3.5 px-3">Brand</th>
                  <th className="py-3.5 px-3">MAC</th>
                  <th className="py-3.5 px-3">Status</th>
                  <th className="py-3.5 px-6 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0] dark:divide-white/[0.06] text-[14px]">
                {activeBlocklist.map((dev) => (
                  <tr key={dev.mac} className="hover:bg-[#f5f5f7] dark:hover:bg-[#2a2a2c]">
                    <td className="py-4 px-6 font-semibold text-[#1d1d1f] dark:text-white">
                      {dev.nickname || dev.name}
                    </td>
                    <td className="py-4 px-3 text-[#333333] dark:text-[#cccccc]">{brandLabel(dev)}</td>
                    <td className="py-4 px-3 font-mono text-[12px] text-[#7a7a7a]">{dev.mac}</td>
                    <td className="py-4 px-3 text-[13px] font-semibold text-rose-600 dark:text-rose-400">{dev.status}</td>
                    <td className="py-4 px-6 text-right">
                      <button
                        type="button"
                        disabled={actionPendingMac === dev.mac}
                        onClick={() => onToggleBlock(dev, 'unblock')}
                        className="apple-link text-[13px]"
                      >
                        Unblock
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : activeTab === 'schedules' ? (
        schedules.length === 0 ? (
          <div className="px-6 py-16 text-center text-[14px] text-[#7a7a7a] dark:text-[#cccccc]/70">
            No active schedules. Add one from any device&apos;s details modal.
          </div>
        ) : (
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse min-w-[600px]">
              <thead>
                <tr className="border-b border-[#e0e0e0] dark:border-white/[0.1] text-[12px] font-semibold tracking-[-0.12px] text-[#7a7a7a] dark:text-[#cccccc]">
                  <th className="py-3.5 px-6">Device</th>
                  <th className="py-3.5 px-3">Type</th>
                  <th className="py-3.5 px-3">Window</th>
                  <th className="py-3.5 px-6 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0] dark:divide-white/[0.06] text-[14px]">
                {schedules.map((s) => (
                  <tr key={s.id} className="hover:bg-[#f5f5f7] dark:hover:bg-[#2a2a2c]">
                    <td className="py-4 px-6">
                      <span className="font-semibold text-[#1d1d1f] dark:text-white">{s.label}</span>
                      <span className="block font-mono text-[12px] text-[#7a7a7a]">{s.mac}</span>
                    </td>
                    <td className="py-4 px-3 text-[#333333] dark:text-[#cccccc]">
                      {s.kind === 'timed_pause' ? 'Timed pause' : 'Daily block'}
                    </td>
                    <td className="py-4 px-3 font-mono text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/80">
                      {s.kind === 'timed_pause'
                        ? `Resumes in ${formatRemaining(s.resumeAt)}`
                        : `${s.startHHMM} – ${s.endHHMM}`}
                    </td>
                    <td className="py-4 px-6 text-right">
                      <button
                        type="button"
                        onClick={() => onDeleteSchedule(s.id)}
                        aria-label="Delete schedule"
                        className="p-1.5 text-[#7a7a7a] hover:text-rose-600 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : activeTab === 'activity' ? (
        <div className="flex flex-col flex-1">
          <div className="px-6 py-4 border-b border-[#e0e0e0] dark:border-white/[0.1] space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-3.5 h-3.5 text-[#7a7a7a] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={activitySearch}
                  onChange={(e) => setActivitySearch(e.target.value)}
                  placeholder="Search events, device name, IP, or MAC…"
                  className="apple-search-input w-full pl-10 pr-9 text-[14px]"
                />
                {activitySearch && (
                  <button
                    type="button"
                    onClick={() => setActivitySearch('')}
                    aria-label="Clear activity search"
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={activityDeviceFilter}
                  onChange={(e) => setActivityDeviceFilter(e.target.value)}
                  aria-label="Filter activity by device"
                  className="apple-input px-3 py-1.5 text-[13px] max-w-[230px]"
                >
                  <option value="ALL">All connected &amp; past devices</option>
                  {deviceDirectory.map((d) => (
                    <option key={d.mac} value={d.mac}>
                      {d.label}
                    </option>
                  ))}
                </select>
                {activities.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearActivities}
                    className="text-[12px] apple-link px-1"
                  >
                    Clear log
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { key: 'all', label: 'All' },
                  { key: 'join', label: 'Joined' },
                  { key: 'leave', label: 'Left' },
                  { key: 'change', label: 'Changed' },
                  { key: 'action', label: 'Actions' },
                  { key: 'system', label: 'System' },
                ] as const
              ).map((opt) => {
                const active = activityTypeFilter === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setActivityTypeFilter(opt.key)}
                    className={`px-3.5 py-1 rounded-full text-[12px] bg-white dark:bg-[#252527] text-[#1d1d1f] dark:text-white transition-transform active:scale-[0.95] ${
                      active
                        ? 'border-2 border-[#0071e3] dark:border-[#2997ff] font-semibold'
                        : 'border border-[#e0e0e0] dark:border-white/[0.14] font-normal'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {filteredActivities.length === 0 ? (
            <div className="px-6 py-16 text-center text-[14px] text-[#7a7a7a] dark:text-[#cccccc]/70">
              No matching activity events recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left border-collapse min-w-[680px]">
                <thead>
                  <tr className="border-b border-[#e0e0e0] dark:border-white/[0.1] text-[12px] font-semibold tracking-[-0.12px] text-[#7a7a7a] dark:text-[#cccccc]">
                    <th className="py-3.5 px-6">Event</th>
                    <th className="py-3.5 px-3">Device</th>
                    <th className="py-3.5 px-3">Details</th>
                    <th className="py-3.5 px-6 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f0f0] dark:divide-white/[0.06] text-[13px]">
                  {filteredActivities.map((ev) => {
                    const matchedDevice = ev.mac ? deviceByMac.get(ev.mac.toUpperCase()) : undefined;
                    const devLabel = matchedDevice
                      ? matchedDevice.nickname || matchedDevice.name
                      : ev.deviceName || ev.mac || 'Router / System';
                    return (
                      <tr key={ev.id} className="hover:bg-[#f5f5f7] dark:hover:bg-[#2a2a2c] transition-colors">
                        <td className="py-3.5 px-6">
                          <div className="flex items-center gap-2.5 min-w-[200px]">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                ev.type === 'join'
                                  ? 'bg-[#0066cc] dark:bg-[#2997ff]'
                                  : ev.type === 'change'
                                    ? 'bg-indigo-500 dark:bg-indigo-400'
                                    : ev.type === 'action'
                                      ? 'bg-[#1d1d1f] dark:bg-white'
                                      : ev.type === 'warning'
                                        ? 'bg-amber-500'
                                        : ev.type === 'error'
                                          ? 'bg-rose-500'
                                          : 'bg-[#7a7a7a] dark:bg-[#cccccc]'
                              }`}
                            />
                            <span className="text-[#1d1d1f] dark:text-white">{ev.title}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-3">
                          {matchedDevice ? (
                            <button
                              type="button"
                              onClick={() => onOpenDetails(matchedDevice)}
                              className="apple-link text-left font-semibold truncate max-w-[180px] block"
                            >
                              {devLabel}
                            </button>
                          ) : (
                            <span className="text-[#333333] dark:text-[#cccccc]">{devLabel}</span>
                          )}
                          {ev.mac && (
                            <span className="block font-mono text-[11px] text-[#7a7a7a] dark:text-[#cccccc]/70">
                              {ev.mac}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/80 max-w-[280px] truncate">
                          {ev.detail || '—'}
                        </td>
                        <td className="py-3.5 px-6 text-right font-mono tabular-nums text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 whitespace-nowrap">
                          {formatDateTime(ev.timestamp)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : showFullSkeleton ? (
        <DeviceTableSkeleton rows={6} />
      ) : backendOnline === false ? (
        <div className="px-6 py-16 text-center flex flex-col items-center">
          <Terminal className="w-6 h-6 text-[#7a7a7a] mb-3" />
          <h4 className="text-[17px] font-semibold tracking-[-0.374px] text-[#1d1d1f] dark:text-white">
            Backend offline
          </h4>
          <p className="text-[14px] text-[#7a7a7a] dark:text-[#cccccc] max-w-sm mt-1">
            {error || 'Start the local Flask server on port 5000.'}
          </p>
          <div className="mt-4 w-full max-w-sm rounded-[11px] border border-[#e0e0e0] dark:border-white/[0.12] bg-[#f5f5f7] dark:bg-[#252527] px-4 py-2.5 flex items-center justify-between gap-2 font-mono text-[12px]">
            <code className="truncate">python3 backend/app.py</code>
            <button
              type="button"
              onClick={copyStartCommand}
              className="text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff]"
              aria-label="Copy start command"
            >
              {copiedCmd ? <Check className="w-3.5 h-3.5 text-[#0066cc]" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <button
            type="button"
            onClick={onRetryScan}
            disabled={isScanning}
            className="apple-btn-primary mt-5 px-5 py-2.5 text-[14px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            Retry
          </button>
        </div>
      ) : devices.length === 0 ? (
        <div className="px-6 py-16 text-center flex flex-col items-center">
          <AlertTriangle className="w-6 h-6 text-[#7a7a7a] mb-3" />
          <h4 className="text-[17px] font-semibold tracking-[-0.374px] text-[#1d1d1f] dark:text-white">
            {authStatus === 'auth_required' ? 'Router login required' : 'No devices found'}
          </h4>
          <p className="text-[14px] text-[#7a7a7a] dark:text-[#cccccc] max-w-md mt-1">
            {error || routerMessage || 'No hosts returned by router or ARP.'}
          </p>
          {warnings.length > 0 && (
            <p className="text-[12px] text-[#7a7a7a] mt-2 max-w-md">{warnings[0]}</p>
          )}
          <div className="mt-5 flex items-center gap-3">
            <button type="button" onClick={onOpenSettings} className="apple-btn-primary px-5 py-2 text-[14px]">
              Settings
            </button>
            <button type="button" onClick={onRetryScan} className="apple-btn-secondary-pill px-5 py-2 text-[14px]">
              Rescan
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Clean Desktop Table */}
          <div className="hidden md:block overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead>
                <tr className="border-b border-[#e0e0e0] dark:border-white/[0.1] text-[12px] font-semibold tracking-[-0.12px] text-[#7a7a7a] dark:text-[#cccccc]">
                  <th className="py-3.5 pl-6 pr-2 w-9">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAll}
                      aria-label="Select all devices"
                      className="rounded-[5px] border-[#d2d2d7] dark:border-white/25 text-[#0066cc] focus:ring-[#0071e3] opacity-60 hover:opacity-100"
                    />
                  </th>
                  <th className="py-3.5 px-3">
                    <button type="button" onClick={() => toggleSort('name')} className="inline-flex items-center gap-1 hover:text-[#1d1d1f] dark:hover:text-white">
                      Device Name <SortCaret active={sortKey === 'name'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="py-3.5 px-3">
                    <button type="button" onClick={() => toggleSort('brand')} className="inline-flex items-center gap-1 hover:text-[#1d1d1f] dark:hover:text-white">
                      Brand <SortCaret active={sortKey === 'brand'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="py-3.5 px-3">
                    <button type="button" onClick={() => toggleSort('ip')} className="inline-flex items-center gap-1 hover:text-[#1d1d1f] dark:hover:text-white">
                      IP Address <SortCaret active={sortKey === 'ip'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="py-3.5 px-3">MAC Address</th>
                  <th className="py-3.5 px-3">
                    <button type="button" onClick={() => toggleSort('band')} className="inline-flex items-center gap-1 hover:text-[#1d1d1f] dark:hover:text-white">
                      Band <SortCaret active={sortKey === 'band'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="py-3.5 px-3">
                    <button type="button" onClick={() => toggleSort('signal')} className="inline-flex items-center gap-1 hover:text-[#1d1d1f] dark:hover:text-white">
                      Signal <SortCaret active={sortKey === 'signal'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0] dark:divide-white/[0.06] text-[14px]">
                <AnimatePresence mode="popLayout" initial={false}>
                  {filteredDevices.map((device) => {
                    const displayName = device.nickname || device.name;
                    const isEditing = editingMac === device.mac;
                    const isBlocked = device.status === 'Blocked';
                    const isPaused = device.status === 'Paused';
                    const isPending = actionPendingMac === device.mac;
                    const isSelected = selectedMacs.has(device.mac);
                    const brand = brandLabel(device);

                    return (
                      <motion.tr
                        key={device.mac}
                        layout
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.15 }}
                        className={`group transition-colors ${
                          device.isNew && !device.trusted ? 'border-l-2 border-l-[#0071e3]' : ''
                        } ${
                          isPending
                            ? 'row-pending-shimmer bg-[#0066cc]/[0.04]'
                            : isSelected
                              ? 'bg-[#f5f5f7] dark:bg-[#2a2a2c]'
                              : 'hover:bg-[#f5f5f7]/75 dark:hover:bg-[#2a2a2c]/70'
                        }`}
                      >
                        <td className="py-4 pl-6 pr-2">
                          <input
                            type="checkbox"
                            disabled={Boolean(device.isGateway)}
                            checked={isSelected}
                            onChange={() => toggleSelectOne(device.mac)}
                            aria-label={`Select ${displayName}`}
                            className={`rounded-[5px] border-[#d2d2d7] dark:border-white/25 text-[#0066cc] focus:ring-[#0071e3] transition-opacity ${
                              isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                            } disabled:opacity-0`}
                          />
                        </td>

                        {/* Device Name */}
                        <td className="py-4 px-3">
                          <div className="flex items-center gap-3 min-w-[170px]">
                            <DeviceIcon
                              type={device.type}
                              className={`w-4 h-4 shrink-0 ${
                                isBlocked
                                  ? 'text-rose-500'
                                  : isPaused
                                    ? 'text-amber-500'
                                    : 'text-[#7a7a7a] dark:text-[#cccccc]'
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              {isEditing ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    commitEdit(device);
                                  }}
                                  className="flex items-center gap-1"
                                >
                                  <input
                                    type="text"
                                    value={editDraft}
                                    onChange={(e) => setEditDraft(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Escape') cancelEdit();
                                    }}
                                    autoFocus
                                    className="apple-input px-2.5 py-1 text-[13px] w-36"
                                  />
                                  <button type="submit" aria-label="Save" className="p-1 text-[#0066cc] dark:text-[#2997ff]">
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button type="button" onClick={cancelEdit} aria-label="Cancel" className="p-1 text-[#7a7a7a]">
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </form>
                              ) : (
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => startEditing(device)}
                                    className="font-semibold tracking-[-0.224px] text-[#1d1d1f] dark:text-white hover:text-[#0066cc] dark:hover:text-[#2997ff] transition-colors truncate text-left"
                                    title="Click to rename"
                                  >
                                    {displayName}
                                  </button>
                                  {device.trusted && (
                                    <Star className="w-3 h-3 text-[#0066cc] dark:text-[#2997ff] fill-current shrink-0" />
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => onToggleTrusted(device.mac, !device.trusted)}
                                    aria-label={device.trusted ? 'Remove trust' : 'Mark trusted'}
                                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff] transition-opacity shrink-0"
                                  >
                                    <Star className={`w-3 h-3 ${device.trusted ? 'fill-current text-[#0066cc] dark:text-[#2997ff]' : ''}`} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => startEditing(device)}
                                    aria-label={`Rename ${displayName}`}
                                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white transition-opacity shrink-0"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                              {(isPending || isBlocked || isPaused || device.isGateway || (device.isNew && !device.trusted) || (device.nickname && device.hostname)) && (
                                <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70 mt-0.5 truncate">
                                  {isPending
                                    ? 'Updating…'
                                    : isBlocked
                                      ? 'Blocked'
                                      : isPaused
                                        ? 'Paused'
                                        : device.isGateway
                                          ? 'Gateway'
                                          : device.isNew && !device.trusted
                                            ? 'New device'
                                            : device.hostname}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Brand */}
                        <td
                          className="py-4 px-3 text-[#333333] dark:text-[#cccccc] max-w-[190px] truncate"
                          title={`${device.brand || 'Unknown'} · ${device.vendor}`}
                        >
                          {brand}
                        </td>

                        {/* IP */}
                        <td className="py-4 px-3 font-mono tabular-nums text-[13px] text-[#1d1d1f] dark:text-white whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            {device.ip}
                            <button
                              type="button"
                              onClick={() => void copyField(`ip-${device.mac}`, 'IP', device.ip)}
                              aria-label={`Copy IP ${device.ip}`}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff] transition-opacity"
                            >
                              {copiedCell === `ip-${device.mac}` ? <Check className="w-3 h-3 text-[#0066cc]" /> : <Copy className="w-3 h-3" />}
                            </button>
                          </span>
                        </td>

                        {/* MAC */}
                        <td
                          className="py-4 px-3 font-mono text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/80 whitespace-nowrap"
                          title={device.isRandomizedMac ? 'Randomized / Private Wi-Fi MAC' : 'Hardware MAC'}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {device.mac}
                            <button
                              type="button"
                              onClick={() => void copyField(`mac-${device.mac}`, 'MAC', device.mac)}
                              aria-label={`Copy MAC ${device.mac}`}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff] transition-opacity"
                            >
                              {copiedCell === `mac-${device.mac}` ? <Check className="w-3 h-3 text-[#0066cc]" /> : <Copy className="w-3 h-3" />}
                            </button>
                          </span>
                        </td>

                        {/* Band */}
                        <td className={`py-4 px-3 text-[13px] font-semibold whitespace-nowrap ${BAND_COLOR[device.band]}`}>
                          {device.band === 'Unknown' ? '—' : device.band}
                        </td>

                        {/* Signal */}
                        <td className="py-4 px-3 whitespace-nowrap">
                          <SignalBars signal={device.signal} band={device.band} />
                        </td>

                        {/* Actions */}
                        <td className="py-4 px-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2.5">
                            {!device.isGateway && (
                              <>
                                <button
                                  type="button"
                                  disabled={isPending}
                                  onClick={() => handleBlockClick(device)}
                                  aria-label={isBlocked ? `Unblock ${displayName}` : `Block ${displayName}`}
                                  className="inline-flex items-center gap-1 text-[13px] apple-link disabled:opacity-35 transition-transform active:scale-[0.95]"
                                >
                                  {isPending ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : isBlocked ? (
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                  ) : (
                                    <ShieldBan className="w-3.5 h-3.5" />
                                  )}
                                  <span className="hidden xl:inline">{isBlocked ? 'Unblock' : 'Block'}</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isPending}
                                  onClick={() => handlePauseClick(device)}
                                  aria-label={isBlocked || isPaused ? `Resume ${displayName}` : `Pause ${displayName}`}
                                  className="p-1 rounded-full text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white transition-colors disabled:opacity-35"
                                >
                                  {isBlocked || isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              onClick={() => onOpenDetails(device)}
                              aria-label={`Details for ${displayName}`}
                              className="p-1 rounded-full text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white transition-colors"
                            >
                              <Info className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </motion.tr>
                    );
                  })}
                </AnimatePresence>
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="md:hidden divide-y divide-[#f0f0f0] dark:divide-white/[0.06] flex-1">
            {filteredDevices.map((device) => {
              const displayName = device.nickname || device.name;
              const isBlocked = device.status === 'Blocked';
              const isPaused = device.status === 'Paused';
              const isPending = actionPendingMac === device.mac;
              const brand = brandLabel(device);

              return (
                <div
                  key={device.mac}
                  className={`p-5 space-y-2.5 ${
                    device.isNew && !device.trusted ? 'border-l-2 border-l-[#0071e3]' : ''
                  } ${isPending ? 'row-pending-shimmer' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <DeviceIcon type={device.type} className="w-4 h-4 text-[#7a7a7a] shrink-0" />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenDetails(device)}
                          className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white truncate block text-left"
                        >
                          {displayName}
                        </button>
                        <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/80 truncate">
                          {brand !== '—' ? `${brand} · ` : ''}
                          <span className="font-mono tabular-nums">{device.ip}</span>
                        </p>
                      </div>
                    </div>
                    <span className={`text-[12px] font-semibold shrink-0 ${BAND_COLOR[device.band]}`}>
                      {device.band === 'Unknown' ? '—' : device.band}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="font-mono text-[#7a7a7a] truncate">{device.mac}</span>
                    <div className="flex items-center gap-2.5 shrink-0">
                      {!device.isGateway && (
                        <>
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleBlockClick(device)}
                            aria-label={isBlocked ? 'Unblock' : 'Block'}
                            className="apple-link p-1"
                          >
                            {isBlocked ? <ShieldCheck className="w-3.5 h-3.5" /> : <ShieldBan className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handlePauseClick(device)}
                            aria-label={isBlocked || isPaused ? 'Resume' : 'Pause'}
                            className="p-1 text-[#7a7a7a]"
                          >
                            {isBlocked || isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenDetails(device)}
                        aria-label="Details"
                        className="p-1 text-[#7a7a7a]"
                      >
                        <Info className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {filteredDevices.length === 0 && devices.length > 0 && (
            <div className="py-14 px-4 text-center">
              <p className="text-[14px] text-[#7a7a7a] dark:text-[#cccccc]">
                No devices match your filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setActiveFilter('ALL');
                }}
                className="mt-2.5 text-[13px] apple-link"
              >
                Clear filters
              </button>
            </div>
          )}

          {/* Quiet Footer */}
          <div className="px-6 py-3 border-t border-[#f0f0f0] dark:border-white/[0.06] flex items-center justify-between gap-2 text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70">
            <span>{isScanning ? 'Refreshing…' : source === 'router' ? 'Router direct' : 'Local ARP'}</span>
            <span className="font-mono tabular-nums">{formatTime(lastScan)}</span>
          </div>
        </>
      )}
    </section>
  );
}
