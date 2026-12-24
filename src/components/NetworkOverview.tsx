import { useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Eye, EyeOff, Gauge, Loader2, RefreshCw } from 'lucide-react';
import { motion } from 'framer-motion';
import type {
  AuthStatus,
  DataSource,
  RouterInfo,
  SpeedTestResult,
  ToastItem,
  WifiBandSettings,
  WifiSettingsResponse,
} from '../types/network';
import { formatTime12 } from '../utils/formatTime';
import { OverviewSkeleton } from './Skeletons';

interface NetworkOverviewProps {
  online: number;
  blocked: number;
  band5: number;
  band24: number;
  lan: number;
  unknownBand: number;
  source: DataSource;
  lastScan: string | null;
  authStatus: AuthStatus;
  routerInfo: RouterInfo | null;
  wifiSettings: WifiSettingsResponse | null;
  wifiLoading: boolean;
  speedTest: SpeedTestResult | null;
  speedTesting: boolean;
  speedError: string | null;
  isLoading: boolean;
  onOpenSettings: () => void;
  onOpenWifiSettings: () => void;
  onRefreshWifi: () => void;
  onRunSpeedTest: () => void;
  onNotify: (message: string, type?: ToastItem['type'], title?: string, durationMs?: number) => void;
}

interface GroupedWifiEntry {
  key: string;
  label: string;
  ssid: string | null;
  password: string | null;
  passwordReadable: boolean;
}

function groupWifiBands(bands: WifiBandSettings[]): GroupedWifiEntry[] {
  const groups: GroupedWifiEntry[] = [];
  for (const b of bands) {
    const existing = groups.find(
      (g) =>
        g.ssid === b.ssid &&
        g.password === b.password &&
        g.passwordReadable === b.passwordReadable
    );
    if (existing) {
      existing.label = `${existing.label} / ${b.band}`;
    } else {
      groups.push({
        key: b.band,
        label: b.band,
        ssid: b.ssid,
        password: b.password,
        passwordReadable: b.passwordReadable,
      });
    }
  }
  return groups;
}

function formatSyncTime(iso: string | null): string | null {
  if (!iso) return null;
  const formatted = formatTime12(iso);
  return formatted === '—' ? null : formatted;
}

export function NetworkOverview({
  online,
  blocked,
  band5,
  band24,
  lan,
  unknownBand,
  source,
  lastScan,
  authStatus,
  routerInfo,
  wifiSettings,
  wifiLoading,
  speedTest,
  speedTesting,
  speedError,
  isLoading,
  onOpenSettings,
  onOpenWifiSettings,
  onRefreshWifi,
  onRunSpeedTest,
  onNotify,
}: NetworkOverviewProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (isLoading) {
    return <OverviewSkeleton />;
  }

  const knownBandTotal = band5 + band24 + lan;
  const denom = knownBandTotal > 0 ? knownBandTotal : 1;
  const pct5 = (band5 / denom) * 100;
  const pct24 = (band24 / denom) * 100;
  const pctLan = (lan / denom) * 100;

  const groupedWifi = wifiSettings?.bands ? groupWifiBands(wifiSettings.bands) : [];
  const primaryWifi = groupedWifi[0] || null;
  const fallbackSsid = routerInfo?.ssid || null;
  const displaySsid = primaryWifi?.ssid || fallbackSsid;
  const syncTime = formatSyncTime(lastScan);

  const copyText = async (key: string, label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      onNotify(`${label} copied to clipboard.`, 'success', `${label} copied`, 2200);
      window.setTimeout(() => setCopiedKey(null), 1400);
    } catch {
      onNotify(`Could not copy ${label.toLowerCase()}.`, 'error', 'Copy failed');
    }
  };

  return (
    <section className="flex flex-col md:flex-row md:items-end justify-between gap-3 sm:gap-4 pb-1">
      {/* Left: Flat inline stats (no 4 boxes) */}
      <div className="flex flex-wrap items-center gap-x-4 sm:gap-x-6 gap-y-2.5">
        <div className="flex items-baseline gap-1.5 sm:gap-2">
          <motion.span
            key={online}
            initial={{ opacity: 0.45 }}
            animate={{ opacity: 1 }}
            className="text-[24px] sm:text-[28px] lg:text-[32px] font-semibold tracking-[-0.03em] tabular-nums text-[#1d1d1f] dark:text-white leading-none"
          >
            {online}
          </motion.span>
          <span className="text-[12px] sm:text-[13px] text-[#7a7a7a] dark:text-[#cccccc]/80">online</span>
        </div>

        <span className="h-4 sm:h-5 w-px bg-[#d2d2d7] dark:bg-white/[0.12]" aria-hidden="true" />

        <div className="flex items-baseline gap-1.5 sm:gap-2">
          <motion.span
            key={blocked}
            initial={{ opacity: 0.45 }}
            animate={{ opacity: 1 }}
            className={`text-[24px] sm:text-[28px] lg:text-[32px] font-semibold tracking-[-0.03em] tabular-nums leading-none ${
              blocked > 0
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-[#1d1d1f] dark:text-white'
            }`}
          >
            {blocked}
          </motion.span>
          <span className="text-[12px] sm:text-[13px] text-[#7a7a7a] dark:text-[#cccccc]/80">blocked</span>
        </div>

        {knownBandTotal > 0 && (
          <>
            <span className="hidden sm:inline-block h-5 w-px bg-[#d2d2d7] dark:bg-white/[0.12]" aria-hidden="true" />
            <div className="flex flex-col gap-1.5 min-w-[140px] sm:min-w-[170px] lg:min-w-[200px]">
              <div className="flex items-baseline gap-3 text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/80 tabular-nums">
                <span>
                  <strong className="font-semibold text-[#0066cc] dark:text-[#2997ff]">{band5}</strong> 5G
                </span>
                <span>
                  <strong className="font-semibold text-[#1d1d1f] dark:text-white">{band24}</strong> 2.4G
                </span>
                <span>
                  <strong className="font-semibold text-[#7a7a7a] dark:text-[#cccccc]">{lan}</strong> LAN
                </span>
                {unknownBand > 0 && <span>{unknownBand} other</span>}
              </div>
              <div className="h-[2.5px] w-full rounded-full bg-[#e0e0e0] dark:bg-white/[0.1] overflow-hidden flex">
                <motion.div
                  className="h-full bg-[#0066cc] dark:bg-[#2997ff]"
                  initial={false}
                  animate={{ width: `${pct5}%` }}
                  transition={{ duration: 0.35 }}
                />
                <motion.div
                  className="h-full bg-[#1d1d1f] dark:bg-white"
                  initial={false}
                  animate={{ width: `${pct24}%` }}
                  transition={{ duration: 0.35 }}
                />
                <motion.div
                  className="h-full bg-[#7a7a7a]"
                  initial={false}
                  animate={{ width: `${pctLan}%` }}
                  transition={{ duration: 0.35 }}
                />
              </div>
            </div>
          </>
        )}

        <span className="h-4 sm:h-5 w-px bg-[#d2d2d7] dark:bg-white/[0.12]" aria-hidden="true" />

        {/* Inline Internet Speed Indicator (click to retest) */}
        <button
          type="button"
          onClick={onRunSpeedTest}
          disabled={speedTesting}
          title={
            speedTest
              ? `Down: ${speedTest.downloadMbps ?? '—'} Mbps · Up: ${speedTest.uploadMbps ?? '—'} Mbps · Ping: ${speedTest.pingMs ?? '—'} ms · Tested ${formatSyncTime(speedTest.measuredAt) || ''} (${speedTest.server}) — click to retest`
              : speedError || 'Run real internet speed test'
          }
          aria-label={speedTesting ? 'Testing internet speed' : 'Run internet speed test'}
          className="inline-flex items-center gap-2 text-[12px] sm:text-[13px] rounded-full px-2 -mx-2 py-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors disabled:cursor-default tabular-nums shrink-0"
        >
          {speedTest ? (
            <span className={`inline-flex items-center gap-2 ${speedTesting ? 'opacity-55' : ''}`}>
              <span className="inline-flex items-center gap-1 text-[#1d1d1f] dark:text-white font-semibold">
                {speedTesting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0066cc] dark:text-[#2997ff]" />
                ) : (
                  <ArrowDown className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
                )}
                <span>{speedTest.downloadMbps != null ? speedTest.downloadMbps : '—'}</span>
                <span className="font-normal text-[11px] sm:text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75">
                  Mbps
                </span>
              </span>
              {speedTest.uploadMbps != null && (
                <span className="hidden sm:inline-flex items-center gap-0.5 text-[#7a7a7a] dark:text-[#cccccc]/80 text-[12px]">
                  <ArrowUp className="w-3 h-3" />
                  <span>{speedTest.uploadMbps}</span>
                </span>
              )}
              {speedTest.pingMs != null && (
                <span className="hidden md:inline text-[#7a7a7a] dark:text-[#cccccc]/65 text-[12px]">
                  {speedTest.pingMs} ms
                </span>
              )}
            </span>
          ) : speedTesting ? (
            <span className="inline-flex items-center gap-1.5 text-[#7a7a7a] dark:text-[#cccccc]/80">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0066cc] dark:text-[#2997ff]" />
              <span>Testing…</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[#7a7a7a] hover:text-[#0066cc] dark:text-[#cccccc]/75 dark:hover:text-[#2997ff]">
              <Gauge className="w-3.5 h-3.5" />
              <span>{speedError ? 'Retry speed' : 'Speed'}</span>
            </span>
          )}
        </button>

        {(syncTime || source !== 'none') && (
          <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/65 tabular-nums">
            {source === 'arp' ? 'ARP' : source === 'router' ? 'Router' : ''}
            {source !== 'none' && syncTime ? ' · ' : ''}
            {syncTime ? `Updated ${syncTime}` : ''}
          </span>
        )}
      </div>

      {/* Right: Compact inline Wi-Fi name & password control */}
      <div className="flex flex-wrap items-center gap-x-2.5 sm:gap-x-3 gap-y-1.5 text-[12px] sm:text-[13px] text-[#7a7a7a] dark:text-[#cccccc]/80 min-w-0">
        {primaryWifi ? (
          <>
            <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
              <span className="text-[#1d1d1f] dark:text-white font-semibold truncate max-w-[180px] sm:max-w-[260px] lg:max-w-[320px]">
                {displaySsid || 'Wi-Fi'}
              </span>
              {displaySsid && (
                <button
                  type="button"
                  onClick={() => void copyText('ssid', 'Wi-Fi name', displaySsid)}
                  aria-label="Copy Wi-Fi name"
                  title="Copy Wi-Fi name"
                  className="text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff] shrink-0"
                >
                  {copiedKey === 'ssid' ? (
                    <Check className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </span>

            {primaryWifi.passwordReadable && primaryWifi.password && (
              <>
                <span className="text-[#d2d2d7] dark:text-white/20" aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[#1d1d1f] dark:text-white">
                  <span>{showPassword ? primaryWifi.password : '••••••••'}</span>
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide Wi-Fi password' : 'Show Wi-Fi password'}
                    title={showPassword ? 'Hide password' : 'Show password'}
                    className="text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyText('pw', 'Wi-Fi password', primaryWifi.password!)}
                    aria-label="Copy Wi-Fi password"
                    title="Copy password"
                    className="text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff]"
                  >
                    {copiedKey === 'pw' ? (
                      <Check className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </span>
              </>
            )}

            {groupedWifi.length > 1 && (
              <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/65">
                ({groupedWifi.length} bands)
              </span>
            )}

            {authStatus === 'authenticated' && (
              <button
                type="button"
                disabled={wifiLoading}
                onClick={onRefreshWifi}
                aria-label="Refresh Wi-Fi details"
                title="Refresh Wi-Fi details"
                className="text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff] disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${wifiLoading ? 'animate-spin' : ''}`} />
              </button>
            )}

            <button
              type="button"
              onClick={onOpenWifiSettings}
              className="text-[12px] apple-link shrink-0"
            >
              Edit Wi-Fi
            </button>
          </>
        ) : authStatus === 'authenticated' ? (
          <button
            type="button"
            onClick={onOpenWifiSettings}
            className="text-[12px] apple-link"
          >
            {wifiLoading ? 'Loading Wi-Fi…' : 'Manage Wi-Fi'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-[12px] apple-link"
          >
            Connect router
          </button>
        )}
      </div>
    </section>
  );
}
