import { motion } from 'framer-motion';
import {
  Bell,
  BellOff,
  ChevronDown,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Settings,
  Sun,
  Wifi,
} from 'lucide-react';
import type { ConnectionBadgeState, DataSource } from '../types/network';

interface HeaderProps {
  connectionState: ConnectionBadgeState;
  source: DataSource;
  routerIp: string;
  routerLabel?: string | null;
  countdown: number;
  refreshInterval: number;
  autoRefreshPaused: boolean;
  alertsEnabled: boolean;
  isScanning: boolean;
  theme: 'dark' | 'light';
  onScanNow: () => void;
  onChangeInterval: (seconds: number) => void;
  onTogglePause: () => void;
  onToggleAlerts: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

const STATUS_META: Record<ConnectionBadgeState, { label: string; dot: string }> = {
  connected: { label: 'Connected', dot: 'bg-emerald-400' },
  auth_required: { label: 'Auth required', dot: 'bg-amber-400' },
  offline: { label: 'Offline', dot: 'bg-rose-400' },
};

const INTERVAL_OPTIONS = [
  { value: 10, label: '10s' },
  { value: 15, label: '15s' },
  { value: 30, label: '30s' },
  { value: 60, label: '60s' },
  { value: 0, label: 'Manual' },
];

export function Header({
  connectionState,
  source,
  routerIp,
  routerLabel,
  countdown,
  refreshInterval,
  autoRefreshPaused,
  alertsEnabled,
  isScanning,
  theme,
  onScanNow,
  onChangeInterval,
  onTogglePause,
  onToggleAlerts,
  onToggleTheme,
  onOpenSettings,
}: HeaderProps) {
  const status = STATUS_META[connectionState];
  const isManualOrPaused = autoRefreshPaused || refreshInterval === 0;
  const progressPct = isManualOrPaused
    ? 0
    : Math.max(0, Math.min(100, ((refreshInterval - countdown) / refreshInterval) * 100));

  return (
    <div className="sticky top-0 z-30">
      {/* global-nav: 44px pure black */}
      <nav className="apple-global-nav w-full px-4 sm:px-6 lg:px-8 xl:px-10 2xl:px-12 flex items-center justify-between gap-4">
        <div className="flex items-center gap-5 min-w-0">
          <span className="inline-flex items-center gap-2 text-white font-semibold shrink-0">
            <Wifi className="w-3.5 h-3.5" strokeWidth={2} />
            <span>Wi-Fi Admin</span>
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-[#cccccc] truncate">
            <span className={`inline-block w-1.5 h-1.5 rounded-full ${status.dot}`} />
            {status.label}
          </span>
          <span className="hidden md:inline font-mono tabular-nums text-[#cccccc]">
            {routerIp}
          </span>
          {source !== 'none' && (
            <span className="hidden lg:inline text-[#cccccc]">
              {source === 'router' ? 'Router direct' : 'Local ARP'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-4 shrink-0 text-[#cccccc]">
          <button
            type="button"
            onClick={onToggleAlerts}
            aria-label={alertsEnabled ? 'Disable alerts' : 'Enable alerts'}
            title={alertsEnabled ? 'New device alerts on' : 'Enable new device alerts'}
            className="hover:text-white transition-colors inline-flex items-center gap-1.5"
          >
            {alertsEnabled ? (
              <Bell className="w-3.5 h-3.5 text-[#2997ff]" />
            ) : (
              <BellOff className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Alerts</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Settings"
            className="hover:text-white transition-colors inline-flex items-center gap-1.5"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Settings</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="hover:text-white transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </nav>

      {/* sub-nav-frosted: 52px frosted parchment */}
      <header className="apple-sub-nav w-full relative">
        <div className="w-full h-full px-4 sm:px-6 lg:px-8 xl:px-10 2xl:px-12 flex items-center justify-between gap-4">
          <h1 className="text-[19px] sm:text-[21px] font-semibold tracking-[0.231px] text-[#1d1d1f] dark:text-white truncate">
            {routerLabel || 'Network'}
          </h1>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:inline-flex items-center gap-2 text-[12px] text-[#333333] dark:text-[#cccccc]">
              <button
                type="button"
                onClick={onTogglePause}
                aria-label={isManualOrPaused ? 'Resume auto-refresh' : 'Pause auto-refresh'}
                className="p-1.5 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
              >
                {isManualOrPaused ? (
                  <Play className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
                ) : (
                  <Pause className="w-3.5 h-3.5" />
                )}
              </button>
              <span className="font-mono tabular-nums w-8 text-right">
                {isScanning ? '…' : isManualOrPaused ? 'Off' : `${countdown}s`}
              </span>
              <div className="relative inline-flex items-center">
                <select
                  value={refreshInterval}
                  onChange={(e) => onChangeInterval(Number(e.target.value))}
                  aria-label="Auto-refresh interval"
                  className="appearance-none bg-transparent text-[#0066cc] dark:text-[#2997ff] text-[12px] font-normal pl-1 pr-4 py-1 focus:outline-none cursor-pointer"
                >
                  {INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-white dark:bg-[#272729] text-[#1d1d1f] dark:text-white">
                      {opt.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3 h-3 text-[#0066cc] dark:text-[#2997ff] absolute right-0 pointer-events-none" />
              </div>
            </div>

            <button
              type="button"
              onClick={onScanNow}
              disabled={isScanning}
              className="apple-btn-primary text-[13px] px-4 py-1.5"
              title="Scan now (shortcut: R)"
            >
              <motion.span
                className="flex items-center justify-center"
                animate={isScanning ? { rotate: 360 } : { rotate: 0 }}
                transition={
                  isScanning
                    ? { duration: 0.9, repeat: Infinity, ease: 'linear' }
                    : { duration: 0.2 }
                }
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </motion.span>
              <span>{isScanning ? 'Scanning…' : 'Scan'}</span>
            </button>
          </div>
        </div>

        {/* Hairline auto-refresh progress indicator */}
        <div
          className={`absolute bottom-0 left-0 right-0 h-[1.5px] overflow-hidden ${
            isScanning ? 'scan-shimmer-bar' : ''
          }`}
        >
          {!isScanning && !isManualOrPaused && (
            <motion.div
              className="h-full bg-[#0066cc] dark:bg-[#2997ff]"
              initial={false}
              animate={{ width: `${progressPct}%` }}
              transition={{ duration: 0.85, ease: 'easeOut' }}
            />
          )}
        </div>
      </header>
    </div>
  );
}
