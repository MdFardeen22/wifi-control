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
import type { ConnectionBadgeState } from '../types/network';

interface HeaderProps {
  connectionState: ConnectionBadgeState;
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
  connected: { label: 'Connected', dot: 'bg-emerald-500' },
  auth_required: { label: 'Auth required', dot: 'bg-amber-500' },
  offline: { label: 'Offline', dot: 'bg-rose-500' },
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
    <header className="apple-top-bar sticky top-0 z-30 w-full">
      <div className="w-full max-w-[1920px] mx-auto h-full px-3 sm:px-5 md:px-6 lg:px-8 xl:px-10 2xl:px-12 flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Brand / Network name + quiet status */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <Wifi className="w-4 h-4 text-[#0066cc] dark:text-[#2997ff] shrink-0" strokeWidth={2} />
          <h1 className="text-[15px] sm:text-[17px] font-semibold tracking-[-0.3px] text-[#1d1d1f] dark:text-white truncate">
            {routerLabel || 'Wi-Fi Admin'}
          </h1>
          <span
            title={`${status.label} · ${routerIp}`}
            className="inline-flex items-center gap-1.5 text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 shrink-0"
          >
            <span className={`inline-block w-1.5 h-1.5 rounded-full ${status.dot}`} />
            {connectionState !== 'connected' ? (
              <span className="hidden sm:inline">{status.label}</span>
            ) : (
              <span className="hidden sm:inline font-mono tabular-nums">{routerIp}</span>
            )}
          </span>
        </div>

        {/* Right: Controls */}
        <div className="flex items-center gap-1 sm:gap-1.5 lg:gap-2 shrink-0">
          <div className="hidden md:inline-flex items-center gap-1 text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/80 mr-1">
            <button
              type="button"
              onClick={onTogglePause}
              aria-label={isManualOrPaused ? 'Resume auto-refresh' : 'Pause auto-refresh'}
              title={isManualOrPaused ? 'Resume auto-refresh' : 'Pause auto-refresh'}
              className="p-1.5 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
            >
              {isManualOrPaused ? (
                <Play className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
              ) : (
                <Pause className="w-3.5 h-3.5" />
              )}
            </button>
            <span className="font-mono tabular-nums w-7 text-right">
              {isScanning ? '…' : isManualOrPaused ? 'Off' : `${countdown}s`}
            </span>
            <div className="relative inline-flex items-center">
              <select
                value={refreshInterval}
                onChange={(e) => onChangeInterval(Number(e.target.value))}
                aria-label="Auto-refresh interval"
                className="appearance-none bg-transparent text-[#0066cc] dark:text-[#2997ff] text-[12px] pl-1 pr-4 py-1 focus:outline-none cursor-pointer"
              >
                {INTERVAL_OPTIONS.map((opt) => (
                  <option
                    key={opt.value}
                    value={opt.value}
                    className="bg-white dark:bg-[#272729] text-[#1d1d1f] dark:text-white"
                  >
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
            aria-label={isScanning ? 'Scanning' : 'Scan network'}
            className="apple-btn-primary text-[13px] px-2.5 sm:px-3.5 py-1.5 mr-0.5 sm:mr-1"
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
            <span className="hidden sm:inline">{isScanning ? 'Scanning' : 'Scan'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleAlerts}
            aria-label={alertsEnabled ? 'Disable alerts' : 'Enable alerts'}
            title={alertsEnabled ? 'Alerts on' : 'Enable alerts'}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#7a7a7a] hover:text-[#1d1d1f] dark:text-[#cccccc]/80 dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
          >
            {alertsEnabled ? (
              <Bell className="w-4 h-4 text-[#0066cc] dark:text-[#2997ff]" />
            ) : (
              <BellOff className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Settings"
            title="Settings"
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#7a7a7a] hover:text-[#1d1d1f] dark:text-[#cccccc]/80 dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#7a7a7a] hover:text-[#1d1d1f] dark:text-[#cccccc]/80 dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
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
  );
}
