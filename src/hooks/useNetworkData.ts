import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActivityEvent,
  ActivityType,
  AuthStatus,
  BackupPayload,
  BlockActionResponse,
  BulkActionResponse,
  ConnectionBadgeState,
  DataSource,
  DetectedRouterForm,
  DeviceHistoryResponse,
  DevicesApiResponse,
  DeviceSchedule,
  DnsQueriesResponse,
  HealthApiResponse,
  MetricsPoint,
  NetworkDevice,
  PingResult,
  PublicDnsConfig,
  PublicRouterConfig,
  RouterInfo,
  SpeedTestResponse,
  SpeedTestResult,
  ToastItem,
  UpdateConfigResponse,
  UpdateDnsConfigPayload,
  UpdateDnsConfigResponse,
  UpdateRouterConfigPayload,
  WifiSettingsResponse,
  WifiUpdatePayload,
  WifiUpdateResponse,
} from '../types/network';
import { loadPinToken, savePinToken } from '../utils/deviceMeta';
import { formatHHMM12 } from '../utils/formatTime';

const MAX_ACTIVITY_ITEMS = 120;

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function useNetworkData() {
  const [rawDevices, setRawDevices] = useState<NetworkDevice[]>([]);
  const [offlineDevices, setOfflineDevices] = useState<NetworkDevice[]>([]);
  const [activeBlocklist, setActiveBlocklist] = useState<NetworkDevice[]>([]);
  const [metricsHistory, setMetricsHistory] = useState<MetricsPoint[]>([]);
  const [schedules, setSchedules] = useState<DeviceSchedule[]>([]);
  const [source, setSource] = useState<DataSource>('none');
  const [arpMethod, setArpMethod] = useState<string | null>(null);
  const [scraperMethod, setScraperMethod] = useState<string>('none');
  const [authStatus, setAuthStatus] = useState<AuthStatus>('unknown');
  const [routerReachable, setRouterReachable] = useState(false);
  const [routerMessage, setRouterMessage] = useState('');
  const [routerInfo, setRouterInfo] = useState<RouterInfo | null>(null);
  const [health, setHealth] = useState<HealthApiResponse | null>(null);
  const [publicConfig, setPublicConfig] = useState<PublicRouterConfig | null>(null);
  const [dnsConfig, setDnsConfig] = useState<PublicDnsConfig | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [hasCompletedFirstScan, setHasCompletedFirstScan] = useState(false);
  const [lastScan, setLastScan] = useState<string | null>(null);

  // SQLite-backed UI preferences (defaults until /api/preferences loads)
  const [theme, setThemeState] = useState<'dark' | 'light'>('dark');
  const [refreshInterval, setRefreshIntervalState] = useState<number>(15);
  const [autoRefreshPaused, setAutoRefreshPaused] = useState(false);
  const [countdown, setCountdown] = useState<number>(15);
  const [alertsEnabled, setAlertsEnabledState] = useState<boolean>(false);
  const [lockoutCooldownSec, setLockoutCooldownSec] = useState<number>(0);

  // Optional PIN lock
  const [pinEnabled, setPinEnabled] = useState(false);
  const [pinUnlocked, setPinUnlocked] = useState(true);
  const [pinToken, setPinToken] = useState<string>(() => loadPinToken());

  const [activities, setActivities] = useState<ActivityEvent[]>([]);
  const [wifiSettings, setWifiSettings] = useState<WifiSettingsResponse | null>(null);
  const [wifiSettingsLoading, setWifiSettingsLoading] = useState(false);
  const [speedTest, setSpeedTest] = useState<SpeedTestResult | null>(null);
  const [speedTesting, setSpeedTesting] = useState(false);
  const [speedError, setSpeedError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [actionPendingMac, setActionPendingMac] = useState<string | null>(null);
  const [detectedFormsByMac, setDetectedFormsByMac] = useState<Record<string, DetectedRouterForm[]>>({});

  const isScanningRef = useRef(false);
  const speedTestingRef = useRef(false);
  const wifiLoadedRef = useRef(false);
  const wifiLoadingRef = useRef(false);
  const hasBaselineRef = useRef(false);
  const previousDeviceMapRef = useRef<Map<string, NetworkDevice>>(new Map());
  const activitiesCountRef = useRef(0);
  const alertsRef = useRef(alertsEnabled);
  const pinTokenRef = useRef(pinToken);
  const refreshIntervalRef = useRef(refreshInterval);
  const pausedRef = useRef(autoRefreshPaused);

  useEffect(() => {
    activitiesCountRef.current = activities.length;
  }, [activities.length]);
  useEffect(() => {
    alertsRef.current = alertsEnabled;
  }, [alertsEnabled]);
  useEffect(() => {
    pinTokenRef.current = pinToken;
  }, [pinToken]);
  useEffect(() => {
    refreshIntervalRef.current = refreshInterval;
  }, [refreshInterval]);
  useEffect(() => {
    pausedRef.current = autoRefreshPaused;
  }, [autoRefreshPaused]);

  const apiFetch = useCallback(async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (pinTokenRef.current) {
      headers.set('X-Admin-Pin-Token', pinTokenRef.current);
    }
    const res = await fetch(url, { ...init, headers, cache: 'no-store' });
    if (res.status === 401 && !url.includes('/api/auth/')) {
      setPinEnabled(true);
      setPinUnlocked(false);
    }
    return res;
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (
      message: string,
      type: ToastItem['type'] = 'info',
      title?: string,
      durationMs?: number
    ) => {
      const id = makeId();
      const defaultDurations: Record<ToastItem['type'], number> = {
        success: 4200,
        info: 4200,
        warning: 5500,
        error: 6200,
      };
      const resolvedDuration = durationMs ?? defaultDurations[type];
      setToasts((prev) => [
        ...prev.slice(-3),
        { id, type, title, message, durationMs: resolvedDuration, createdAt: Date.now() },
      ]);
    },
    []
  );

  const pushActivity = useCallback((type: ActivityType, title: string, detail?: string) => {
    setActivities((prev) =>
      [{ id: makeId(), type, title, detail, timestamp: new Date().toISOString() }, ...prev].slice(
        0,
        MAX_ACTIVITY_ITEMS
      )
    );
  }, []);

  const sendBrowserNotification = useCallback((title: string, body: string) => {
    if (!alertsRef.current || typeof Notification === 'undefined') return;
    if (Notification.permission === 'granted') {
      try {
        new Notification(title, { body, icon: '/icon.svg' });
      } catch {
        // Ignore browser notification restrictions
      }
    }
  }, []);

  const fetchPersistentHistory = useCallback(async () => {
    try {
      const [histRes, schedRes] = await Promise.all([
        apiFetch('/api/history'),
        apiFetch('/api/schedules'),
      ]);
      if (histRes.ok) {
        const hist = (await histRes.json()) as {
          activities?: ActivityEvent[];
          metricsHistory?: MetricsPoint[];
          activeBlocklist?: NetworkDevice[];
        };
        if (Array.isArray(hist.activities)) setActivities(hist.activities);
        if (Array.isArray(hist.metricsHistory)) setMetricsHistory(hist.metricsHistory);
        if (Array.isArray(hist.activeBlocklist)) setActiveBlocklist(hist.activeBlocklist);
      }
      if (schedRes.ok) {
        const sd = (await schedRes.json()) as { schedules?: DeviceSchedule[] };
        if (Array.isArray(sd.schedules)) setSchedules(sd.schedules);
      }
    } catch {
      // Handled by scanDevices
    }
  }, [apiFetch]);

  const fetchHealthAndConfig = useCallback(async () => {
    try {
      const authRes = await apiFetch('/api/auth/status');
      if (authRes.ok) {
        const ad = (await authRes.json()) as { pinEnabled: boolean; unlocked: boolean };
        setPinEnabled(ad.pinEnabled);
        setPinUnlocked(ad.unlocked);
        if (ad.pinEnabled && !ad.unlocked) return false;
      }

      const [healthRes, configRes, dnsCfgRes, prefsRes] = await Promise.all([
        apiFetch('/api/health'),
        apiFetch('/api/config'),
        apiFetch('/api/dns/config'),
        apiFetch('/api/preferences'),
      ]);
      if (healthRes.ok) {
        const healthData = (await healthRes.json()) as HealthApiResponse;
        setHealth(healthData);
        if (typeof healthData.lockoutCooldownSec === 'number') {
          setLockoutCooldownSec(healthData.lockoutCooldownSec);
        }
      }
      if (configRes.ok) {
        const cfgData = (await configRes.json()) as PublicRouterConfig;
        setPublicConfig(cfgData);
      }
      if (dnsCfgRes.ok) {
        const dnsData = (await dnsCfgRes.json()) as PublicDnsConfig;
        setDnsConfig(dnsData);
      }
      if (prefsRes.ok) {
        const prefs = (await prefsRes.json()) as {
          theme?: 'dark' | 'light';
          refreshInterval?: number;
          alertsEnabled?: boolean;
        };
        if (prefs.theme === 'light' || prefs.theme === 'dark') {
          setThemeState(prefs.theme);
        }
        if (typeof prefs.refreshInterval === 'number' && [0, 10, 15, 30, 60].includes(prefs.refreshInterval)) {
          setRefreshIntervalState(prefs.refreshInterval);
          setAutoRefreshPaused(prefs.refreshInterval === 0);
          if (prefs.refreshInterval > 0) setCountdown(prefs.refreshInterval);
        }
        if (typeof prefs.alertsEnabled === 'boolean') {
          setAlertsEnabledState(prefs.alertsEnabled);
        }
      }
      return true;
    } catch {
      return true;
    }
  }, [apiFetch]);

  const scanDevices = useCallback(
    async (manual = false) => {
      if (isScanningRef.current) return;
      isScanningRef.current = true;
      setIsScanning(true);
      const nextSec = refreshIntervalRef.current || 15;
      setCountdown(nextSec);

      try {
        const res = await apiFetch(manual ? '/api/devices?manual=1' : '/api/devices');
        if (res.status === 401) {
          setPinEnabled(true);
          setPinUnlocked(false);
          setHasCompletedFirstScan(true);
          return;
        }
        if (!res.ok) {
          throw new Error(`Backend responded with HTTP ${res.status}`);
        }
        const data = (await res.json()) as DevicesApiResponse;

        setBackendOnline(true);
        setRawDevices(data.devices || []);
        if (Array.isArray(data.offlineDevices)) setOfflineDevices(data.offlineDevices);
        if (Array.isArray(data.metricsHistory)) setMetricsHistory(data.metricsHistory);
        if (Array.isArray(data.activeBlocklist)) setActiveBlocklist(data.activeBlocklist);
        if (typeof data.lockoutCooldownSec === 'number') {
          setLockoutCooldownSec(data.lockoutCooldownSec);
        }
        setSource(data.source);
        setArpMethod(data.arpMethod);
        setScraperMethod(data.scraperMethod);
        setAuthStatus(data.authStatus);
        setRouterReachable(data.routerReachable);
        setRouterMessage(data.routerMessage || '');
        setRouterInfo(data.routerInfo || null);
        setWarnings(data.warnings || []);
        setError(data.error);
        setLastScan(data.lastScan || new Date().toISOString());
        setHasCompletedFirstScan(true);

        // Alert user about brand-new untrusted devices discovered in this scan
        const newMacs = new Set((data.newDeviceMacs || []).map((m) => m.toUpperCase()));
        if (newMacs.size > 0) {
          const newlyAdded = (data.devices || []).filter((d) =>
            newMacs.has(d.mac.toUpperCase())
          );
          for (const d of newlyAdded.slice(0, 3)) {
            if (!d.trusted) {
              const label = d.nickname || d.name;
              const brandLabel = d.brand && d.brand !== 'Unknown' ? d.brand : d.vendor;
              pushToast(
                `${label} (${brandLabel}) joined at ${d.ip}.`,
                'warning',
                'New device detected',
                7000
              );
              sendBrowserNotification(
                'New device on Wi-Fi',
                `${label} • ${brandLabel} • ${d.ip}`
              );
            }
          }
        }

        // Track in-memory baseline to keep instant toast feedback if SQLite wasn't queried
        const incomingMap = new Map<string, NetworkDevice>();
        for (const dev of data.devices || []) {
          incomingMap.set(dev.mac.toUpperCase(), dev);
        }
        hasBaselineRef.current = incomingMap.size > 0 || hasBaselineRef.current;
        previousDeviceMapRef.current = incomingMap;

        if (manual) {
          if (data.devices.length > 0) {
            const sourceLabel =
              data.source === 'router'
                ? `Router (${data.scraperMethod})`
                : `local ARP (${data.arpMethod || 'arp'})`;
            pushToast(
              `Detected ${data.devices.length} live device${data.devices.length === 1 ? '' : 's'} via ${sourceLabel}.`,
              'success',
              'Scan complete'
            );
          } else if (data.error) {
            pushToast(
              'Returned 0 devices — check backend status or router credentials.',
              'warning',
              'Scan completed with warning'
            );
          } else {
            pushToast(
              'No active devices were detected on the local subnet.',
              'info',
              'Scan complete'
            );
          }
        }

        void fetchHealthAndConfig();
        void fetchPersistentHistory();
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to reach local backend API at http://127.0.0.1:5000';
        const wasOnline = backendOnline !== false;
        setBackendOnline(false);
        setRawDevices([]);
        setSource('none');
        setArpMethod(null);
        setAuthStatus('unreachable');
        setRouterReachable(false);
        setError(
          `Backend API unreachable (${message}). Start the Flask server on port 5000 so Vite can proxy /api requests.`
        );
        setHasCompletedFirstScan(true);
        previousDeviceMapRef.current = new Map();
        hasBaselineRef.current = false;

        if (manual || wasOnline) {
          pushActivity('error', 'Backend API offline', 'Start backend/app.py on http://127.0.0.1:5000');
        }
        if (manual) {
          pushToast(
            'Unable to reach local API. Run python3 backend/app.py on port 5000.',
            'error',
            'Backend unreachable'
          );
        }
      } finally {
        isScanningRef.current = false;
        setIsScanning(false);
      }
    },
    [apiFetch, backendOnline, fetchHealthAndConfig, fetchPersistentHistory, pushActivity, pushToast, sendBrowserNotification]
  );

  const runSpeedTest = useCallback(
    async (notify = false) => {
      if (speedTestingRef.current) return;
      speedTestingRef.current = true;
      setSpeedTesting(true);
      setSpeedError(null);
      try {
        const res = await apiFetch('/api/speedtest', { method: 'POST' });
        const data = (await res.json()) as SpeedTestResponse;
        if (!res.ok || !data.ok || !data.result) {
          const msg = data.error || 'Speed test failed.';
          setSpeedError(msg);
          if (notify) pushToast(msg, 'warning', 'Speed test failed');
          return;
        }
        setSpeedTest(data.result);
        if (notify) {
          const parts: string[] = [];
          if (data.result.downloadMbps != null) parts.push(`↓ ${data.result.downloadMbps} Mbps`);
          if (data.result.uploadMbps != null) parts.push(`↑ ${data.result.uploadMbps} Mbps`);
          if (data.result.pingMs != null) parts.push(`${data.result.pingMs} ms`);
          pushToast(parts.join(' · ') || 'Speed test complete.', 'success', 'Internet speed', 3200);
        }
      } catch {
        setSpeedError('Could not reach backend for speed test.');
        if (notify) pushToast('Could not run speed test.', 'error', 'Speed test failed');
      } finally {
        speedTestingRef.current = false;
        setSpeedTesting(false);
      }
    },
    [apiFetch, pushToast]
  );

  const fetchInitialSpeedTest = useCallback(async () => {
    try {
      const res = await apiFetch('/api/speedtest');
      if (!res.ok) return;
      const data = (await res.json()) as SpeedTestResponse;
      if (data.result) {
        setSpeedTest(data.result);
        const ageMs = Date.now() - new Date(data.result.measuredAt).getTime();
        if (Number.isFinite(ageMs) && ageMs < 10 * 60 * 1000) return;
      }
      if (!data.running) {
        void runSpeedTest(false);
      }
    } catch {
      // Ignore quietly on initial load
    }
  }, [apiFetch, runSpeedTest]);

  // Initial load (respects optional PIN lock)
  useEffect(() => {
    void (async () => {
      const ok = await fetchHealthAndConfig();
      if (ok) {
        void fetchInitialSpeedTest();
        await Promise.all([fetchPersistentHistory(), scanDevices(false)]);
      } else {
        setHasCompletedFirstScan(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Configurable auto-refresh countdown (respects Pause & Manual=0)
  useEffect(() => {
    const timer = window.setInterval(() => {
      setLockoutCooldownSec((prev) => (prev > 0 ? prev - 1 : 0));
      if (pausedRef.current || refreshIntervalRef.current <= 0 || !pinUnlocked) return;
      setCountdown((prev) => {
        if (isScanningRef.current) return prev;
        if (prev <= 1) {
          void scanDevices(false);
          return refreshIntervalRef.current;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pinUnlocked, scanDevices]);

  const savePreferences = useCallback(
    async (patch: { theme?: 'dark' | 'light'; refreshInterval?: number; alertsEnabled?: boolean }) => {
      try {
        await apiFetch('/api/preferences', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
      } catch {
        // Keep UI responsive even if backend is temporarily offline
      }
    },
    [apiFetch]
  );

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      void savePreferences({ theme: next });
      return next;
    });
  }, [savePreferences]);

  const setRefreshInterval = useCallback((seconds: number) => {
    setRefreshIntervalState(seconds);
    void savePreferences({ refreshInterval: seconds });
    if (seconds === 0) {
      setAutoRefreshPaused(true);
      pushToast('Automatic scanning switched to Manual mode.', 'info', 'Auto-refresh updated', 2600);
    } else {
      setAutoRefreshPaused(false);
      setCountdown(seconds);
      pushToast(`Auto-refresh set to every ${seconds} seconds.`, 'success', 'Auto-refresh updated', 2600);
    }
  }, [pushToast, savePreferences]);

  const toggleAutoRefreshPaused = useCallback(() => {
    setAutoRefreshPaused((prev) => {
      const next = !prev;
      if (!next && refreshIntervalRef.current === 0) {
        setRefreshIntervalState(15);
        void savePreferences({ refreshInterval: 15 });
        setCountdown(15);
      }
      return next;
    });
  }, [savePreferences]);

  const setAlertsEnabled = useCallback(async (enabled: boolean) => {
    if (enabled && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') {
          pushToast('Browser notification permission was denied.', 'warning', 'Alerts not enabled');
          setAlertsEnabledState(false);
          void savePreferences({ alertsEnabled: false });
          return;
        }
      } catch {
        // Ignore
      }
    }
    setAlertsEnabledState(enabled);
    void savePreferences({ alertsEnabled: enabled });
    pushToast(
      enabled
        ? 'You will be alerted when a new untrusted device joins.'
        : 'Browser alerts for new devices turned off.',
      enabled ? 'success' : 'info',
      enabled ? 'Alerts enabled' : 'Alerts disabled',
      3000
    );
  }, [pushToast, savePreferences]);

  const clearActivities = useCallback(async () => {
    const count = activitiesCountRef.current;
    if (count === 0) return;
    setActivities([]);
    try {
      await apiFetch('/api/history/activity', { method: 'DELETE' });
    } catch {
      // Ignore if backend offline
    }
    pushToast(
      `Removed ${count} recorded event${count === 1 ? '' : 's'} from the activity feed.`,
      'success',
      'Activity log cleared',
      3200
    );
  }, [apiFetch, pushToast]);

  const updateNickname = useCallback(
    (mac: string, nickname: string) => {
      const norm = mac.toUpperCase();
      const trimmed = nickname.trim();
      setRawDevices((prev) =>
        prev.map((d) => (d.mac.toUpperCase() === norm ? { ...d, nickname: trimmed || undefined } : d))
      );
      setOfflineDevices((prev) =>
        prev.map((d) => (d.mac.toUpperCase() === norm ? { ...d, nickname: trimmed || undefined } : d))
      );
      void apiFetch('/api/devices/nickname', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mac: norm, nickname: trimmed }),
      }).then(() => fetchPersistentHistory()).catch(() => {});
      pushToast(
        trimmed
          ? `${norm} renamed to "${trimmed}".`
          : `Restored default device name for ${norm}.`,
        'success',
        trimmed ? 'Nickname saved' : 'Nickname cleared',
        3400
      );
    },
    [apiFetch, fetchPersistentHistory, pushToast]
  );

  const toggleTrusted = useCallback(
    async (mac: string, trusted: boolean) => {
      const norm = mac.toUpperCase();
      setRawDevices((prev) =>
        prev.map((d) => (d.mac.toUpperCase() === norm ? { ...d, trusted } : d))
      );
      setOfflineDevices((prev) =>
        prev.map((d) => (d.mac.toUpperCase() === norm ? { ...d, trusted } : d))
      );
      try {
        const res = await apiFetch('/api/devices/trust', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mac: norm, trusted }),
        });
        if (res.ok) {
          pushToast(
            trusted
              ? `${norm} marked as trusted.`
              : `${norm} removed from trusted list.`,
            'success',
            trusted ? 'Device trusted' : 'Trust removed',
            2800
          );
          void fetchPersistentHistory();
        }
      } catch {
        pushToast('Could not update trust status.', 'error', 'Action failed');
      }
    },
    [apiFetch, fetchPersistentHistory, pushToast]
  );

  const pingDevice = useCallback(
    async (ip: string): Promise<PingResult> => {
      const res = await apiFetch(`/api/devices/ping?ip=${encodeURIComponent(ip)}&count=3`);
      return (await res.json()) as PingResult;
    },
    [apiFetch]
  );

  const fetchDeviceHistory = useCallback(
    async (mac: string): Promise<DeviceHistoryResponse | null> => {
      try {
        const res = await apiFetch(`/api/devices/${encodeURIComponent(mac)}/history`);
        if (!res.ok) return null;
        return (await res.json()) as DeviceHistoryResponse;
      } catch {
        return null;
      }
    },
    [apiFetch]
  );

  const saveDnsConfig = useCallback(
    async (payload: UpdateDnsConfigPayload): Promise<UpdateDnsConfigResponse> => {
      const res = await apiFetch('/api/dns/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as UpdateDnsConfigResponse;
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Failed to save DNS config (HTTP ${res.status})`);
      }
      setDnsConfig(data.config);
      if (data.testResult) {
        pushToast(
          data.testResult.message,
          data.testResult.ok ? 'success' : 'warning',
          data.testResult.ok ? 'DNS connected' : 'DNS test failed'
        );
      } else {
        pushToast(data.message, 'success', 'DNS settings saved');
      }
      return data;
    },
    [apiFetch, pushToast]
  );

  const fetchDnsQueries = useCallback(
    async (params?: { client?: string; search?: string; limit?: number }): Promise<DnsQueriesResponse> => {
      const qs = new URLSearchParams();
      if (params?.client) qs.set('client', params.client);
      if (params?.search) qs.set('search', params.search);
      qs.set('limit', String(params?.limit ?? 120));
      const res = await apiFetch(`/api/dns/queries?${qs.toString()}`);
      const data = (await res.json()) as DnsQueriesResponse;
      if (!res.ok && !data.error) {
        throw new Error(`DNS query failed (HTTP ${res.status})`);
      }
      return data;
    },
    [apiFetch]
  );

  const saveConfig = useCallback(
    async (payload: UpdateRouterConfigPayload): Promise<UpdateConfigResponse> => {
      const res = await apiFetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as UpdateConfigResponse;
      if (!res.ok) {
        throw new Error(data.error || `Failed to save config (HTTP ${res.status})`);
      }
      setPublicConfig(data.config);
      if (data.testResult) {
        setAuthStatus(data.testResult.authStatus);
        setRouterReachable(data.testResult.routerReachable);
        setRouterMessage(data.testResult.message);
        pushToast(
          data.testResult.message,
          data.testResult.authStatus === 'authenticated' ? 'success' : 'warning',
          data.testResult.authStatus === 'authenticated'
            ? 'Router connected'
            : 'Settings saved — auth pending'
        );
        if (data.testResult.authStatus === 'authenticated') {
          void scanDevices(false);
        }
      } else {
        pushToast(
          payload.clearPassword
            ? 'Saved router password cleared from RAM.'
            : 'Router configuration updated in RAM for this session.',
          'success',
          payload.clearPassword ? 'Password cleared' : 'Settings saved'
        );
        void fetchHealthAndConfig();
      }
      return data;
    },
    [apiFetch, fetchHealthAndConfig, pushToast, scanDevices]
  );

  const toggleDeviceAccess = useCallback(
    async (
      device: NetworkDevice,
      action: 'block' | 'unblock' | 'pause' | 'resume'
    ): Promise<BlockActionResponse | null> => {
      setActionPendingMac(device.mac);
      try {
        const res = await apiFetch('/api/devices/block', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mac: device.mac, action }),
        });
        const data = (await res.json()) as BlockActionResponse;
        if (data.detectedForms && data.detectedForms.length > 0) {
          setDetectedFormsByMac((prev) => ({
            ...prev,
            [device.mac.toUpperCase()]: data.detectedForms || [],
          }));
        }

        const label = device.nickname || device.name;
        const actionTitles: Record<typeof action, string> = {
          block: 'Device blocked',
          unblock: 'Device unblocked',
          pause: 'Wi-Fi paused',
          resume: 'Wi-Fi resumed',
        };
        if (data.appliedOnRouter) {
          pushToast(
            data.message || `${label} (${device.mac}) updated on your router.`,
            'success',
            actionTitles[action]
          );
          void scanDevices(false);
        } else {
          pushToast(
            data.message || data.error || 'Router model requires manual MAC filter fields.',
            'warning',
            'Router action not applied'
          );
        }
        return data;
      } catch {
        pushToast(
          `Could not reach backend to ${action} ${device.nickname || device.name}.`,
          'error',
          'Action failed'
        );
        return null;
      } finally {
        setActionPendingMac(null);
      }
    },
    [apiFetch, pushToast, scanDevices]
  );

  const bulkToggleAccess = useCallback(
    async (macs: string[], action: 'block' | 'unblock' | 'pause' | 'resume') => {
      try {
        const res = await apiFetch('/api/devices/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ macs, action }),
        });
        const data = (await res.json()) as BulkActionResponse;
        if (data.appliedCount > 0) {
          pushToast(
            `Applied "${action}" to ${data.appliedCount} of ${data.total} device(s).`,
            'success',
            'Bulk action complete'
          );
          void scanDevices(false);
        } else {
          pushToast(
            data.error || `Could not apply "${action}" on router (${data.appliedCount}/${data.total}).`,
            'warning',
            'Bulk action incomplete'
          );
        }
      } catch {
        pushToast('Failed to reach backend for bulk action.', 'error', 'Bulk action failed');
      }
    },
    [apiFetch, pushToast, scanDevices]
  );

  const createTimedPause = useCallback(
    async (device: NetworkDevice, durationMinutes: number) => {
      setActionPendingMac(device.mac);
      try {
        const res = await apiFetch('/api/schedules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mac: device.mac,
            label: device.nickname || device.name,
            kind: 'timed_pause',
            durationMinutes,
          }),
        });
        const data = (await res.json()) as { ok: boolean; message?: string; error?: string };
        if (res.ok && data.ok) {
          pushToast(
            `${device.nickname || device.name} paused for ${durationMinutes} min (auto-resumes automatically).`,
            'success',
            'Timed pause active'
          );
          void scanDevices(false);
        } else {
          pushToast(
            data.message || data.error || 'Could not apply timed pause on router.',
            'warning',
            'Pause not applied'
          );
        }
      } catch {
        pushToast('Failed to schedule timed pause.', 'error', 'Schedule failed');
      } finally {
        setActionPendingMac(null);
      }
    },
    [apiFetch, pushToast, scanDevices]
  );

  const createDailySchedule = useCallback(
    async (device: NetworkDevice, startHHMM: string, endHHMM: string) => {
      try {
        const res = await apiFetch('/api/schedules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mac: device.mac,
            label: device.nickname || device.name,
            kind: 'daily',
            startHHMM,
            endHHMM,
          }),
        });
        const data = (await res.json()) as { ok: boolean; error?: string };
        if (res.ok && data.ok) {
          pushToast(
            `${device.nickname || device.name} will be blocked daily ${formatHHMM12(startHHMM)}–${formatHHMM12(endHHMM)}.`,
            'success',
            'Schedule saved'
          );
          void fetchPersistentHistory();
        } else {
          pushToast(data.error || 'Invalid schedule window.', 'warning', 'Schedule rejected');
        }
      } catch {
        pushToast('Failed to save daily schedule.', 'error', 'Schedule failed');
      }
    },
    [apiFetch, fetchPersistentHistory, pushToast]
  );

  const deleteSchedule = useCallback(
    async (id: number) => {
      try {
        const res = await apiFetch(`/api/schedules/${id}`, { method: 'DELETE' });
        if (res.ok) {
          setSchedules((prev) => prev.filter((s) => s.id !== id));
          pushToast('Schedule removed.', 'success', 'Schedule deleted', 2800);
          void fetchPersistentHistory();
        }
      } catch {
        pushToast('Failed to delete schedule.', 'error', 'Delete failed');
      }
    },
    [apiFetch, fetchPersistentHistory, pushToast]
  );

  const rebootRouter = useCallback(async () => {
    try {
      const res = await apiFetch('/api/router/reboot', { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; appliedOnRouter?: boolean; message?: string };
      if (data.appliedOnRouter) {
        pushToast(data.message || 'Router reboot submitted.', 'success', 'Reboot initiated', 6500);
      } else {
        pushToast(data.message || 'Reboot endpoint not detected on this firmware.', 'warning', 'Reboot not applied', 6000);
      }
      void fetchPersistentHistory();
    } catch {
      pushToast('Failed to reach backend for reboot request.', 'error', 'Reboot failed');
    }
  }, [apiFetch, fetchPersistentHistory, pushToast]);

  const fetchWifiSettings = useCallback(async (): Promise<WifiSettingsResponse> => {
    if (!wifiLoadingRef.current) {
      wifiLoadingRef.current = true;
      setWifiSettingsLoading(true);
    }
    try {
      const res = await apiFetch('/api/router/wifi');
      const data = (await res.json()) as WifiSettingsResponse & { error?: string };
      if (!res.ok && !data.bands) {
        throw new Error(data.message || data.error || `HTTP ${res.status}`);
      }
      setWifiSettings(data);
      wifiLoadedRef.current = true;
      return data;
    } finally {
      wifiLoadingRef.current = false;
      setWifiSettingsLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (authStatus === 'authenticated') {
      if (!wifiLoadedRef.current && !wifiLoadingRef.current) {
        void fetchWifiSettings().catch(() => {
          // Keep UI honest without noisy toast on background load
        });
      }
    } else if (authStatus === 'auth_required' || authStatus === 'unreachable') {
      wifiLoadedRef.current = false;
      setWifiSettings(null);
    }
  }, [authStatus, fetchWifiSettings]);

  const updateWifiSettings = useCallback(
    async (payload: WifiUpdatePayload): Promise<WifiUpdateResponse> => {
      const res = await apiFetch('/api/router/wifi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as WifiUpdateResponse;
      if (data.appliedOnRouter) {
        pushToast(
          data.message || 'Wi-Fi settings updated on router.',
          'success',
          'Wi-Fi updated',
          6000
        );
        void Promise.all([fetchPersistentHistory(), fetchWifiSettings(), scanDevices(true)]);
      } else {
        pushToast(
          data.message || data.error || 'Could not update Wi-Fi settings on router.',
          res.status === 501 ? 'warning' : 'error',
          res.status === 501 ? 'Manual update required' : 'Wi-Fi update failed',
          6500
        );
      }
      return data;
    },
    [apiFetch, fetchPersistentHistory, pushToast, scanDevices]
  );

  const exportBackup = useCallback(async () => {
    try {
      const res = await apiFetch('/api/backup');
      if (!res.ok) throw new Error('Backup failed');
      const data = (await res.json()) as BackupPayload;
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wifi-admin-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      pushToast('Exported nicknames, trusted devices, and daily schedules.', 'success', 'Backup downloaded');
    } catch {
      pushToast('Could not export backup JSON.', 'error', 'Backup failed');
    }
  }, [apiFetch, pushToast]);

  const importBackup = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const payload = JSON.parse(text) as BackupPayload;
        const res = await apiFetch('/api/backup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = (await res.json()) as {
          ok: boolean;
          restored?: { nicknames: number; trusted: number; schedules: number };
          error?: string;
        };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Import failed');
        }
        const r = data.restored;
        pushToast(
          `Restored ${r?.nicknames ?? 0} nickname(s), ${r?.trusted ?? 0} trusted, ${r?.schedules ?? 0} schedule(s).`,
          'success',
          'Backup restored'
        );
        void Promise.all([fetchPersistentHistory(), scanDevices(false)]);
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Invalid backup JSON file.',
          'error',
          'Restore failed'
        );
      }
    },
    [apiFetch, fetchPersistentHistory, pushToast, scanDevices]
  );

  const updatePin = useCallback(
    async (newPin: string | null) => {
      const res = await apiFetch('/api/auth/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: newPin || '' }),
      });
      const data = (await res.json()) as { ok: boolean; pinEnabled: boolean; token: string | null; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not update PIN.');
      }
      const token = data.token || '';
      setPinEnabled(data.pinEnabled);
      setPinToken(token);
      savePinToken(token);
      setPinUnlocked(true);
      pushToast(
        data.pinEnabled
          ? 'Admin PIN lock enabled for this dashboard.'
          : 'Admin PIN lock removed.',
        'success',
        data.pinEnabled ? 'PIN enabled' : 'PIN disabled'
      );
    },
    [apiFetch, pushToast]
  );

  const verifyPin = useCallback(async (pin: string) => {
    const res = await fetch('/api/auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    });
    const data = (await res.json()) as { ok: boolean; token?: string; error?: string };
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Incorrect PIN.');
    }
    const token = data.token || '';
    pinTokenRef.current = token;
    setPinToken(token);
    savePinToken(token);
    setPinUnlocked(true);
    await Promise.all([fetchHealthAndConfig(), fetchPersistentHistory(), scanDevices(false)]);
    void fetchInitialSpeedTest();
  }, [fetchHealthAndConfig, fetchInitialSpeedTest, fetchPersistentHistory, scanDevices]);

  // Devices come directly from SQLite/backend (no localStorage merge)
  const devices = rawDevices;

  const connectionState: ConnectionBadgeState = useMemo(() => {
    if (backendOnline === false) return 'offline';
    if (authStatus === 'auth_required') return 'auth_required';
    if (source === 'router' && authStatus === 'authenticated') return 'connected';
    if (source === 'arp' && backendOnline === true) {
      return !publicConfig?.passwordConfigured ? 'auth_required' : 'connected';
    }
    if (backendOnline === true && authStatus === 'authenticated') return 'connected';
    if (backendOnline === null) return 'offline';
    return 'auth_required';
  }, [authStatus, backendOnline, publicConfig?.passwordConfigured, source]);

  const kpis = useMemo(() => {
    const total = devices.length;
    const online = devices.filter((d) => d.status === 'Online').length;
    const blocked = devices.filter((d) => d.status === 'Blocked' || d.status === 'Paused').length;
    const band5 = devices.filter((d) => d.band === '5GHz').length;
    const band24 = devices.filter((d) => d.band === '2.4GHz').length;
    const lan = devices.filter((d) => d.band === 'LAN').length;
    const unknownBand = devices.filter((d) => d.band === 'Unknown').length;
    return { total, online, blocked, band5, band24, lan, unknownBand };
  }, [devices]);

  return {
    devices,
    offlineDevices,
    activeBlocklist,
    metricsHistory,
    schedules,
    kpis,
    source,
    arpMethod,
    scraperMethod,
    authStatus,
    routerReachable,
    routerMessage,
    routerInfo,
    wifiSettings,
    wifiSettingsLoading,
    speedTest,
    speedTesting,
    speedError,
    health,
    publicConfig,
    dnsConfig,
    warnings,
    error,
    backendOnline,
    connectionState,
    isScanning,
    hasCompletedFirstScan,
    lastScan,
    countdown,
    theme,
    refreshInterval,
    autoRefreshPaused,
    alertsEnabled,
    lockoutCooldownSec,
    pinEnabled,
    pinUnlocked,
    activities,
    toasts,
    actionPendingMac,
    detectedFormsByMac,
    scanDevices,
    toggleTheme,
    setRefreshInterval,
    toggleAutoRefreshPaused,
    setAlertsEnabled,
    updateNickname,
    toggleTrusted,
    pingDevice,
    fetchDeviceHistory,
    saveConfig,
    saveDnsConfig,
    fetchDnsQueries,
    toggleDeviceAccess,
    bulkToggleAccess,
    createTimedPause,
    createDailySchedule,
    deleteSchedule,
    rebootRouter,
    fetchWifiSettings,
    updateWifiSettings,
    runSpeedTest,
    exportBackup,
    importBackup,
    updatePin,
    verifyPin,
    clearActivities,
    dismissToast,
    pushToast,
  };
}
