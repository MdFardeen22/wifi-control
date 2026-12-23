import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  Check,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Pause,
  Play,
  Shield,
  ShieldBan,
  ShieldCheck,
  Star,
  Wifi,
  X,
} from 'lucide-react';
import type {
  DetectedRouterForm,
  DeviceHistoryResponse,
  NetworkDevice,
  PingResult,
  RouterInfo,
  ToastItem,
  WifiSettingsResponse,
} from '../types/network';
import { DeviceIcon } from './DeviceIcon';
import { SignalBars } from './SignalBars';

interface DeviceDetailsModalProps {
  device: NetworkDevice | null;
  routerInfo?: RouterInfo | null;
  wifiSettings?: WifiSettingsResponse | null;
  detectedForms?: DetectedRouterForm[];
  isPending: boolean;
  onClose: () => void;
  onUpdateNickname: (mac: string, nickname: string) => void;
  onToggleTrusted: (mac: string, trusted: boolean) => void;
  onToggleBlock: (device: NetworkDevice, action: 'block' | 'unblock' | 'pause' | 'resume') => void;
  onPingDevice: (ip: string) => Promise<PingResult>;
  onFetchHistory: (mac: string) => Promise<DeviceHistoryResponse | null>;
  onTimedPause: (device: NetworkDevice, durationMinutes: number) => void;
  onCreateDailySchedule: (device: NetworkDevice, startHHMM: string, endHHMM: string) => void;
  onNotify?: (message: string, type?: ToastItem['type'], title?: string, durationMs?: number) => void;
}

function SignalSparkline({ samples }: { samples: { timestamp: string; signal: number | null }[] }) {
  const valid = samples.filter((s): s is { timestamp: string; signal: number } => s.signal !== null);
  if (valid.length < 2) {
    return (
      <div className="rounded-[11px] bg-[#f5f5f7] dark:bg-[#252527] py-5 px-3 text-center">
        <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70">
          Signal history fills automatically once authenticated with your router.
        </p>
      </div>
    );
  }
  const width = 420;
  const height = 74;
  const pad = 8;
  const minSig = Math.min(-95, ...valid.map((v) => v.signal));
  const maxSig = Math.max(-30, ...valid.map((v) => v.signal));
  const span = Math.max(10, maxSig - minSig);
  const coords = valid.map((v, i) => ({
    x: pad + (i / Math.max(1, valid.length - 1)) * (width - pad * 2),
    y: pad + (1 - (v.signal - minSig) / span) * (height - pad * 2),
  }));
  const line = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const area = `${line} L ${coords[coords.length - 1].x.toFixed(1)} ${(height - pad).toFixed(1)} L ${pad} ${(height - pad).toFixed(1)} Z`;
  const latest = valid[valid.length - 1].signal;

  return (
    <div>
      <div className="rounded-[11px] bg-[#f5f5f7] dark:bg-[#252527] p-1">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[66px] block" preserveAspectRatio="none">
          <path d={area} className="fill-[#0066cc]/[0.08] dark:fill-[#2997ff]/[0.12]" />
          <path
            d={line}
            fill="none"
            stroke="currentColor"
            className="text-[#0066cc] dark:text-[#2997ff]"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <div className="flex justify-between text-[11px] font-mono tabular-nums text-[#7a7a7a] dark:text-[#cccccc]/70 mt-1.5">
        <span>{valid.length} readings</span>
        <span className="font-semibold text-[#1d1d1f] dark:text-white">Latest {latest} dBm</span>
      </div>
    </div>
  );
}

export function DeviceDetailsModal({
  device,
  routerInfo,
  wifiSettings,
  detectedForms,
  isPending,
  onClose,
  onUpdateNickname,
  onToggleTrusted,
  onToggleBlock,
  onPingDevice,
  onFetchHistory,
  onTimedPause,
  onCreateDailySchedule,
  onNotify,
}: DeviceDetailsModalProps) {
  const [nicknameInput, setNicknameInput] = useState('');
  const [editingNickname, setEditingNickname] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showWifiPassword, setShowWifiPassword] = useState(false);
  const [pingResult, setPingResult] = useState<PingResult | null>(null);
  const [pinging, setPinging] = useState(false);
  const [history, setHistory] = useState<DeviceHistoryResponse | null>(null);
  const [schedStart, setSchedStart] = useState('23:00');
  const [schedEnd, setSchedEnd] = useState('06:00');
  const activeMacRef = useRef<string | null>(null);

  useEffect(() => {
    setEditingNickname(false);
    setNicknameInput('');
    setPingResult(null);
    setShowWifiPassword(false);
    setHistory(null);
    activeMacRef.current = device?.mac || null;
    if (device?.mac) {
      const mac = device.mac;
      void onFetchHistory(mac).then((res) => {
        if (activeMacRef.current === mac) setHistory(res);
      });
    }
  }, [device?.mac, onFetchHistory]);

  useEffect(() => {
    if (!device) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [device, onClose]);

  const copyValue = async (key: string, label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      onNotify?.(`${label} (${value}) copied.`, 'success', `${label} copied`, 2400);
      window.setTimeout(() => setCopiedField(null), 1500);
    } catch {
      onNotify?.(`Could not copy ${label.toLowerCase()}.`, 'error', 'Copy failed');
    }
  };

  const runPing = async () => {
    if (!device || device.ip === 'Unknown') return;
    setPinging(true);
    setPingResult(null);
    try {
      const res = await onPingDevice(device.ip);
      setPingResult(res);
      onNotify?.(
        res.reachable
          ? `${device.ip} avg ${res.avgMs} ms (${res.packetLossPct}% loss).`
          : `${device.ip} did not respond.`,
        res.reachable ? 'success' : 'warning',
        res.reachable ? 'Ping complete' : 'Host unreachable',
        3400
      );
    } catch {
      onNotify?.('Could not run ping check.', 'error', 'Ping failed');
    } finally {
      setPinging(false);
    }
  };

  return (
    <AnimatePresence>
      {device && (
        <motion.div
          key="device-details-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
          style={{ backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' }}
        >
          <motion.div
            key="device-details-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="device-details-title"
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl apple-card overflow-hidden max-h-[90vh] flex flex-col"
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-[#e0e0e0] dark:border-white/[0.1] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <DeviceIcon type={device.type} className="w-5 h-5 text-[#7a7a7a] dark:text-[#cccccc] shrink-0" />
                <div className="min-w-0">
                  <h3 id="device-details-title" className="text-[17px] font-semibold tracking-[-0.374px] text-[#1d1d1f] dark:text-white truncate">
                    {device.nickname || device.name}
                  </h3>
                  <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/80 truncate mt-0.5">
                    {device.brand && device.brand !== 'Unknown' ? `${device.brand} · ` : ''}
                    {device.status} · {device.band}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close device details"
                className="apple-btn-icon-circle w-8 h-8 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {/* Nickname & Trust */}
              <div className="p-4 rounded-[11px] bg-[#f5f5f7] dark:bg-[#252527] flex flex-wrap items-center justify-between gap-3">
                {editingNickname ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      onUpdateNickname(device.mac, nicknameInput);
                      setEditingNickname(false);
                    }}
                    className="flex gap-2 flex-1"
                  >
                    <input
                      type="text"
                      value={nicknameInput}
                      onChange={(e) => setNicknameInput(e.target.value)}
                      placeholder="Custom nickname..."
                      autoFocus
                      className="apple-input flex-1 px-3 py-1.5 text-[13px]"
                    />
                    <button type="submit" className="apple-btn-primary px-4 py-1.5 text-[13px]">
                      Save
                    </button>
                    <button type="button" onClick={() => setEditingNickname(false)} className="apple-btn-pearl px-3 py-1.5 text-[13px]">
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <div className="min-w-0">
                      <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 block">Nickname</span>
                      <span className="text-[14px] font-semibold text-[#1d1d1f] dark:text-white">
                        {device.nickname || 'Not customized'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleTrusted(device.mac, !device.trusted)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[13px] transition-transform active:scale-[0.95] ${
                          device.trusted
                            ? 'bg-[#0066cc] text-white'
                            : 'border border-[#e0e0e0] dark:border-white/[0.15] bg-white dark:bg-[#2a2a2c] text-[#1d1d1f] dark:text-white'
                        }`}
                      >
                        <Star className={`w-3.5 h-3.5 ${device.trusted ? 'fill-current' : ''}`} />
                        {device.trusted ? 'Trusted' : 'Trust'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNicknameInput(device.nickname || device.name);
                          setEditingNickname(true);
                        }}
                        className="apple-btn-pearl px-3.5 py-1.5 text-[13px]"
                      >
                        Rename
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* 2-Column Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-[#f0f0f0] dark:bg-white/[0.08] border border-[#e0e0e0] dark:border-white/[0.08] rounded-[11px] overflow-hidden text-[13px]">
                <div className="bg-white dark:bg-[#272729] p-3.5">
                  <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 block">Device Name</span>
                  <span className="font-semibold text-[#1d1d1f] dark:text-white mt-0.5 block truncate">
                    {device.name}
                  </span>
                </div>
                <div className="bg-white dark:bg-[#272729] p-3.5">
                  <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 block">Brand Name</span>
                  <span className="font-semibold text-[#1d1d1f] dark:text-white mt-0.5 block truncate">
                    {device.brand && device.brand !== 'Unknown'
                      ? `${device.brand}${device.brandSource && device.brandSource !== 'unknown' ? ` (${device.brandSource === 'oui' ? 'OUI' : 'Hostname'})` : ''}`
                      : device.vendor === 'Private / Randomized MAC'
                        ? 'Unknown (Private MAC)'
                        : 'Unknown'}
                  </span>
                </div>
                <div className="bg-white dark:bg-[#272729] p-3.5 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 block">IP Address</span>
                    <span className="font-mono tabular-nums font-semibold text-[#1d1d1f] dark:text-white mt-0.5 block">
                      {device.ip}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyValue('ip', 'IP', device.ip)}
                    aria-label="Copy IP"
                    className="p-1.5 text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff]"
                  >
                    {copiedField === 'ip' ? <Check className="w-3.5 h-3.5 text-[#0066cc]" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <div className="bg-white dark:bg-[#272729] p-3.5 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 block">MAC Address</span>
                    <span className="font-mono font-semibold text-[#1d1d1f] dark:text-white mt-0.5 block">
                      {device.mac}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyValue('mac', 'MAC', device.mac)}
                    aria-label="Copy MAC"
                    className="p-1.5 text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff]"
                  >
                    {copiedField === 'mac' ? <Check className="w-3.5 h-3.5 text-[#0066cc]" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <div className="bg-white dark:bg-[#272729] p-3.5">
                  <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 block">Hardware Vendor</span>
                  <span className="text-[#333333] dark:text-[#cccccc] mt-0.5 block truncate">{device.vendor}</span>
                </div>
                <div className="bg-white dark:bg-[#272729] p-3.5">
                  <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 block">Hostname / Signal</span>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <span className="font-mono text-[#333333] dark:text-[#cccccc] truncate">
                      {device.hostname || 'Not reported'}
                    </span>
                    <SignalBars signal={device.signal} band={device.band} />
                  </div>
                </div>
                <div className="bg-white dark:bg-[#272729] p-3.5">
                  <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 block">First Seen</span>
                  <span className="font-mono tabular-nums text-[12px] text-[#333333] dark:text-[#cccccc] mt-0.5 block">
                    {history?.firstSeen || device.firstSeen
                      ? new Date(history?.firstSeen || device.firstSeen || '').toLocaleString()
                      : 'Unknown'}
                  </span>
                </div>
                <div className="bg-white dark:bg-[#272729] p-3.5">
                  <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 block">Last Seen</span>
                  <span className="font-mono tabular-nums text-[12px] text-[#333333] dark:text-[#cccccc] mt-0.5 block">
                    {history?.lastSeen || device.lastSeen
                      ? new Date(history?.lastSeen || device.lastSeen || '').toLocaleString()
                      : 'Unknown'}
                  </span>
                </div>
              </div>

              {/* Current Connected Wi-Fi Name & Password */}
              {(() => {
                const matchedBand =
                  wifiSettings?.bands.find((b) => b.band === device.band) ||
                  wifiSettings?.bands[0];
                const currentSsid = matchedBand?.ssid || routerInfo?.ssid || null;
                const currentPw =
                  matchedBand?.passwordReadable && matchedBand.password
                    ? matchedBand.password
                    : null;
                if (!currentSsid && !currentPw && !matchedBand) return null;
                return (
                  <div className="p-4 rounded-[11px] bg-[#f5f5f7] dark:bg-[#252527] flex flex-wrap items-center justify-between gap-3 text-[13px]">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Wifi className="w-4 h-4 text-[#0066cc] dark:text-[#2997ff] shrink-0" />
                      <div className="min-w-0">
                        <span className="text-[11px] text-[#7a7a7a] dark:text-[#cccccc]/75 block">
                          Current Wi-Fi{matchedBand?.security ? ` · ${matchedBand.security}` : ''}
                        </span>
                        <span className="font-semibold text-[#1d1d1f] dark:text-white truncate block">
                          {currentSsid || '—'}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-[12px]">
                      <span className="text-[#7a7a7a] dark:text-[#cccccc]">Password</span>
                      {currentPw ? (
                        <>
                          <span className="font-mono text-[#1d1d1f] dark:text-white">
                            {showWifiPassword ? currentPw : '••••••••••••'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowWifiPassword((v) => !v)}
                            aria-label={showWifiPassword ? 'Hide Wi-Fi password' : 'Show Wi-Fi password'}
                            className="p-1 text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white"
                          >
                            {showWifiPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyValue('wifi-pw', 'Wi-Fi password', currentPw)}
                            aria-label="Copy Wi-Fi password"
                            className="p-1 text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff]"
                          >
                            {copiedField === 'wifi-pw' ? (
                              <Check className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </>
                      ) : (
                        <span className="text-[#7a7a7a] dark:text-[#cccccc]/70">
                          Not exposed by firmware
                        </span>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Ping + Signal Trend */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-[11px] bg-[#f5f5f7] dark:bg-[#252527] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#1d1d1f] dark:text-white">
                      <Activity className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
                      Ping Latency
                    </span>
                    <button
                      type="button"
                      onClick={() => void runPing()}
                      disabled={pinging || device.ip === 'Unknown'}
                      className="apple-btn-secondary-pill px-3 py-1 text-[12px]"
                    >
                      {pinging && <Loader2 className="w-3 h-3 animate-spin" />}
                      {pinging ? 'Testing…' : 'Ping'}
                    </button>
                  </div>
                  {pingResult ? (
                    <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums text-[12px]">
                      <div className="bg-white dark:bg-[#272729] p-2 rounded-[8px]">
                        <span className="block text-[10px] text-[#7a7a7a] font-sans">Avg</span>
                        <span className="font-semibold">{pingResult.avgMs != null ? `${pingResult.avgMs}ms` : '—'}</span>
                      </div>
                      <div className="bg-white dark:bg-[#272729] p-2 rounded-[8px]">
                        <span className="block text-[10px] text-[#7a7a7a] font-sans">Range</span>
                        <span className="font-semibold">{pingResult.minMs != null ? `${pingResult.minMs}/${pingResult.maxMs}` : '—'}</span>
                      </div>
                      <div className="bg-white dark:bg-[#272729] p-2 rounded-[8px]">
                        <span className="block text-[10px] text-[#7a7a7a] font-sans">Loss</span>
                        <span className={`font-semibold ${(pingResult.packetLossPct ?? 100) === 0 ? 'text-[#0066cc] dark:text-[#2997ff]' : 'text-rose-500'}`}>
                          {pingResult.packetLossPct ?? 100}%
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70">
                      Run a live 3-packet ICMP check against {device.ip}.
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <p className="text-[13px] font-semibold text-[#1d1d1f] dark:text-white">
                    Signal Trend
                  </p>
                  <SignalSparkline samples={history?.samples || []} />
                </div>
              </div>

              {/* Timed Pause & Daily Schedule */}
              {!device.isGateway && (
                <div className="p-4 rounded-[11px] bg-[#f5f5f7] dark:bg-[#252527] flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                  <div className="space-y-2">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#1d1d1f] dark:text-white">
                      <Clock className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
                      Timed Pause
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { label: '30m', min: 30 },
                        { label: '1h', min: 60 },
                        { label: '2h', min: 120 },
                      ].map((opt) => (
                        <button
                          key={opt.min}
                          type="button"
                          disabled={isPending}
                          onClick={() => onTimedPause(device, opt.min)}
                          className="apple-btn-secondary-pill px-3.5 py-1 text-[12px]"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      onCreateDailySchedule(device, schedStart, schedEnd);
                    }}
                    className="flex flex-wrap items-end gap-2"
                  >
                    <label className="text-[11px] text-[#7a7a7a] dark:text-[#cccccc]">
                      From
                      <input type="time" value={schedStart} onChange={(e) => setSchedStart(e.target.value)} className="apple-input block mt-1 px-2 py-1 text-[12px] font-mono" />
                    </label>
                    <label className="text-[11px] text-[#7a7a7a] dark:text-[#cccccc]">
                      To
                      <input type="time" value={schedEnd} onChange={(e) => setSchedEnd(e.target.value)} className="apple-input block mt-1 px-2 py-1 text-[12px] font-mono" />
                    </label>
                    <button type="submit" className="apple-btn-dark-utility px-3.5 py-1.5 text-[12px]">
                      <Shield className="w-3 h-3" />
                      Schedule
                    </button>
                  </form>
                </div>
              )}

              {/* Device Activity History */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] font-semibold text-[#1d1d1f] dark:text-white">
                    Device Activity
                  </p>
                  {history?.activities && history.activities.length > 0 && (
                    <span className="text-[11px] font-mono tabular-nums text-[#7a7a7a] dark:text-[#cccccc]/70">
                      {history.activities.length} event{history.activities.length === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
                {history?.activities && history.activities.length > 0 ? (
                  <div className="rounded-[11px] bg-[#f5f5f7] dark:bg-[#252527] divide-y divide-[#e0e0e0]/70 dark:divide-white/[0.08] max-h-44 overflow-y-auto px-3.5">
                    {history.activities.map((ev) => (
                      <div key={ev.id} className="py-2.5 flex items-start gap-2.5 text-[12px]">
                        <span
                          className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${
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
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[#1d1d1f] dark:text-white truncate">{ev.title}</span>
                            <span className="font-mono tabular-nums text-[11px] text-[#7a7a7a] shrink-0">
                              {new Date(ev.timestamp).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          {ev.detail && (
                            <p className="text-[11px] text-[#7a7a7a] dark:text-[#cccccc]/70 mt-0.5 truncate">
                              {ev.detail}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-[11px] bg-[#f5f5f7] dark:bg-[#252527] py-4 px-3 text-center">
                    <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70">
                      No recorded events for this device yet.
                    </p>
                  </div>
                )}
              </div>

              {detectedForms && detectedForms.length > 0 && (
                <div className="p-3.5 rounded-[11px] bg-[#f5f5f7] dark:bg-[#252527] text-[12px]">
                  <p className="font-semibold text-[#1d1d1f] dark:text-white mb-1.5">
                    Detected Router MAC Filter Form(s)
                  </p>
                  <div className="space-y-1.5 max-h-28 overflow-y-auto">
                    {detectedForms.map((form, i) => (
                      <div key={i} className="font-mono text-[11px] bg-white dark:bg-[#272729] rounded-[8px] p-2">
                        <div>{form.method} {form.action}</div>
                        <div className="text-[#7a7a7a] mt-0.5 break-all">Fields: {form.fields.join(', ')}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Footer Actions */}
              <div className="pt-3 border-t border-[#f0f0f0] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isPending || Boolean(device.isGateway)}
                    onClick={() => {
                      if (device.status !== 'Blocked' && device.type === 'laptop') {
                        const ok = window.confirm(
                          `Block "${device.nickname || device.name}" (${device.mac}) on Wi-Fi?`
                        );
                        if (!ok) return;
                      }
                      onToggleBlock(device, device.status === 'Blocked' ? 'unblock' : 'block');
                    }}
                    className={`px-5 py-2 text-[14px] ${device.status === 'Blocked' ? 'apple-btn-secondary-pill' : 'apple-btn-primary'}`}
                  >
                    {isPending ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : device.status === 'Blocked' ? (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    ) : (
                      <ShieldBan className="w-3.5 h-3.5" />
                    )}
                    {isPending ? 'Applying…' : device.status === 'Blocked' ? 'Unblock' : 'Block'}
                  </button>

                  <button
                    type="button"
                    disabled={isPending || Boolean(device.isGateway)}
                    onClick={() => {
                      if (device.status === 'Online' && device.type === 'laptop') {
                        const ok = window.confirm(
                          `Pause Wi-Fi access for "${device.nickname || device.name}" (${device.mac})?`
                        );
                        if (!ok) return;
                      }
                      onToggleBlock(
                        device,
                        device.status === 'Blocked' || device.status === 'Paused' ? 'resume' : 'pause'
                      );
                    }}
                    className="apple-btn-pearl px-4 py-2 text-[13px]"
                  >
                    {device.status === 'Blocked' || device.status === 'Paused' ? (
                      <Play className="w-3.5 h-3.5" />
                    ) : (
                      <Pause className="w-3.5 h-3.5" />
                    )}
                    {device.status === 'Blocked' || device.status === 'Paused' ? 'Resume' : 'Pause'}
                  </button>
                </div>

                <button type="button" onClick={onClose} className="apple-btn-pearl px-5 py-2 text-[13px]">
                  Close
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
