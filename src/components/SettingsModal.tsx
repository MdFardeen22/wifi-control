import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bell,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Lock,
  Power,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import type {
  DnsProvider,
  PublicDnsConfig,
  PublicRouterConfig,
  UpdateConfigResponse,
  UpdateDnsConfigPayload,
  UpdateDnsConfigResponse,
  UpdateRouterConfigPayload,
  WifiSettingsResponse,
  WifiUpdatePayload,
  WifiUpdateResponse,
} from '../types/network';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab?: 'router' | 'wifi' | 'dns' | 'system';
  config: PublicRouterConfig | null;
  dnsConfig: PublicDnsConfig | null;
  alertsEnabled: boolean;
  pinEnabled: boolean;
  onClose: () => void;
  onSave: (payload: UpdateRouterConfigPayload) => Promise<UpdateConfigResponse>;
  onSaveDns: (payload: UpdateDnsConfigPayload) => Promise<UpdateDnsConfigResponse>;
  onFetchWifiSettings: () => Promise<WifiSettingsResponse>;
  onUpdateWifiSettings: (payload: WifiUpdatePayload) => Promise<WifiUpdateResponse>;
  onToggleAlerts: (enabled: boolean) => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
  onUpdatePin: (pin: string | null) => Promise<void>;
  onRebootRouter: () => Promise<void>;
}

type SettingsTab = 'router' | 'wifi' | 'dns' | 'system';

export function SettingsModal({
  isOpen,
  initialTab = 'router',
  config,
  dnsConfig,
  alertsEnabled,
  pinEnabled,
  onClose,
  onSave,
  onSaveDns,
  onFetchWifiSettings,
  onUpdateWifiSettings,
  onToggleAlerts,
  onExportBackup,
  onImportBackup,
  onUpdatePin,
  onRebootRouter,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [dnsProvider, setDnsProvider] = useState<DnsProvider>('none');
  const [dnsUrl, setDnsUrl] = useState('');
  const [dnsUser, setDnsUser] = useState('');
  const [dnsPassword, setDnsPassword] = useState('');
  const [showDnsPw, setShowDnsPw] = useState(false);
  const [dnsSaving, setDnsSaving] = useState(false);
  const [dnsError, setDnsError] = useState<string | null>(null);
  const [dnsFeedback, setDnsFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [wifiLoading, setWifiLoading] = useState(false);
  const [wifiSaving, setWifiSaving] = useState(false);
  const [wifiData, setWifiData] = useState<WifiSettingsResponse | null>(null);
  const [wifiBand, setWifiBand] = useState<'all' | '2.4GHz' | '5GHz'>('all');
  const [wifiSsidInput, setWifiSsidInput] = useState('');
  const [wifiPassInput, setWifiPassInput] = useState('');
  const [showWifiCurrentPw, setShowWifiCurrentPw] = useState(false);
  const [showWifiNewPw, setShowWifiNewPw] = useState(false);
  const [wifiFeedback, setWifiFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [wifiError, setWifiError] = useState<string | null>(null);
  const [routerIp, setRouterIp] = useState('192.168.1.1');
  const [loginPath, setLoginPath] = useState('/cgi-bin/login_advance.cgi');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [subnet, setSubnet] = useState('192.168.1.1/24');
  const [timeout, setTimeoutVal] = useState(8);
  const [playwrightEnabled, setPlaywrightEnabled] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [testConnection, setTestConnection] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isClearingPw, setIsClearingPw] = useState(false);
  const [isRebooting, setIsRebooting] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
    }
  }, [initialTab, isOpen]);

  const loadWifi = async () => {
    setWifiLoading(true);
    setWifiError(null);
    setWifiFeedback(null);
    try {
      const res = await onFetchWifiSettings();
      setWifiData(res);
      const primary = res.bands.find((b) => b.ssid)?.ssid || '';
      setWifiSsidInput(primary);
      setWifiPassInput('');
    } catch (err) {
      setWifiError(err instanceof Error ? err.message : 'Could not load Wi-Fi settings.');
    } finally {
      setWifiLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && tab === 'wifi') {
      void loadWifi();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, tab]);

  const handleWifiSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setWifiError(null);
    setWifiFeedback(null);
    const trimmedSsid = wifiSsidInput.trim();
    const newPw = wifiPassInput;
    if (!trimmedSsid && !newPw) {
      setWifiError('Enter a new Wi-Fi name or password.');
      return;
    }
    if (trimmedSsid && new TextEncoder().encode(trimmedSsid).length > 32) {
      setWifiError('Wi-Fi name must be 32 bytes or fewer.');
      return;
    }
    if (newPw && (newPw.length < 8 || newPw.length > 63)) {
      setWifiError('Wi-Fi password must be 8 to 63 characters.');
      return;
    }
    const ok = window.confirm(
      `Apply Wi-Fi update to ${wifiBand === 'all' ? 'all detected bands' : wifiBand}? Connected devices may briefly disconnect.`
    );
    if (!ok) return;

    setWifiSaving(true);
    try {
      const res = await onUpdateWifiSettings({
        ssid: trimmedSsid || undefined,
        password: newPw || undefined,
        band: wifiBand,
      });
      setWifiPassInput('');
      setWifiFeedback({ ok: res.appliedOnRouter, message: res.message });
      if (res.appliedOnRouter) {
        void loadWifi();
      }
    } catch (err) {
      setWifiError(err instanceof Error ? err.message : 'Failed to update Wi-Fi settings.');
    } finally {
      setWifiSaving(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setDnsProvider(dnsConfig?.provider || 'none');
      setDnsUrl(dnsConfig?.url || '');
      setDnsUser(dnsConfig?.username || '');
      setDnsPassword('');
      setDnsError(null);
      setDnsFeedback(null);
    }
  }, [isOpen, dnsConfig]);

  const handleDnsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDnsError(null);
    setDnsFeedback(null);
    setDnsSaving(true);
    try {
      const res = await onSaveDns({
        provider: dnsProvider,
        url: dnsUrl.trim(),
        username: dnsUser.trim(),
        password: dnsPassword || undefined,
        testConnection: dnsProvider !== 'none',
      });
      setDnsPassword('');
      setDnsFeedback(
        res.testResult || { ok: true, message: res.message }
      );
    } catch (err) {
      setDnsError(err instanceof Error ? err.message : 'Could not save DNS settings.');
    } finally {
      setDnsSaving(false);
    }
  };

  useEffect(() => {
    if (isOpen && config) {
      setRouterIp(config.routerIp || '192.168.1.1');
      setLoginPath(config.loginPath || '/cgi-bin/login_advance.cgi');
      setUsername(config.username || 'admin');
      setSubnet(config.subnet || '192.168.1.1/24');
      setTimeoutVal(config.timeout || 8);
      setPlaywrightEnabled(config.playwrightEnabled ?? true);
      setPassword('');
      setPinInput('');
      setPinError(null);
      setFormError(null);
      setFeedback(null);
    }
  }, [isOpen, config]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFeedback(null);
    setIsSaving(true);
    try {
      const result = await onSave({
        routerIp,
        loginPath,
        username,
        password: password || undefined,
        subnet,
        timeout,
        playwrightEnabled,
        testConnection,
      });
      setPassword('');
      if (result.testResult) {
        setFeedback({
          ok: result.testResult.authStatus === 'authenticated',
          message: result.testResult.message,
        });
      } else {
        setFeedback({ ok: true, message: result.message });
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearPassword = async () => {
    setIsClearingPw(true);
    setFormError(null);
    try {
      await onSave({
        routerIp,
        loginPath,
        username,
        clearPassword: true,
        subnet,
        timeout,
        playwrightEnabled,
        testConnection: false,
      });
      setPassword('');
      setFeedback({ ok: true, message: 'Saved router password cleared from backend RAM.' });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not clear password.');
    } finally {
      setIsClearingPw(false);
    }
  };

  const handlePinSave = async (clear = false) => {
    setPinError(null);
    setPinBusy(true);
    try {
      await onUpdatePin(clear ? null : pinInput.trim());
      setPinInput('');
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Could not update PIN.');
    } finally {
      setPinBusy(false);
    }
  };

  const handleReboot = async () => {
    const ok = window.confirm(
      `Send reboot command to router at ${routerIp}? Wi-Fi will disconnect for 60–90 seconds.`
    );
    if (!ok) return;
    setIsRebooting(true);
    try {
      await onRebootRouter();
    } finally {
      setIsRebooting(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="settings-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50"
          style={{ backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' }}
        >
          <motion.div
            key="settings-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-modal-title"
            initial={{ opacity: 0, scale: 0.97, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 14 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg md:max-w-xl apple-card rounded-b-none rounded-t-[20px] sm:rounded-[18px] border-b-0 sm:border-b overflow-hidden max-h-[92dvh] sm:max-h-[88dvh] flex flex-col"
          >
            {/* Header */}
            <div className="px-4 sm:px-6 py-4 border-b border-[#e0e0e0] dark:border-white/[0.1] flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 id="settings-modal-title" className="text-[17px] font-semibold tracking-[-0.374px] text-[#1d1d1f] dark:text-white leading-tight">
                  Settings
                </h3>
                <p className="text-[12px] font-mono text-[#7a7a7a] dark:text-[#cccccc]/70 mt-0.5">
                  http://{routerIp}{loginPath}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close settings"
                className="apple-btn-icon-circle w-8 h-8 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Underline Tabs */}
            <div className="flex px-4 sm:px-6 gap-5 sm:gap-6 border-b border-[#e0e0e0] dark:border-white/[0.1] shrink-0 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setTab('router')}
                className={`py-3 text-[13px] border-b-2 transition-colors whitespace-nowrap ${
                  tab === 'router'
                    ? 'border-[#0066cc] dark:border-[#2997ff] text-[#1d1d1f] dark:text-white font-semibold'
                    : 'border-transparent text-[#7a7a7a] dark:text-[#cccccc]/75 font-normal'
                }`}
              >
                Router
              </button>
              <button
                type="button"
                onClick={() => setTab('wifi')}
                className={`py-3 text-[13px] border-b-2 transition-colors whitespace-nowrap ${
                  tab === 'wifi'
                    ? 'border-[#0066cc] dark:border-[#2997ff] text-[#1d1d1f] dark:text-white font-semibold'
                    : 'border-transparent text-[#7a7a7a] dark:text-[#cccccc]/75 font-normal'
                }`}
              >
                Wi-Fi
              </button>
              <button
                type="button"
                onClick={() => setTab('dns')}
                className={`py-3 text-[13px] border-b-2 transition-colors whitespace-nowrap ${
                  tab === 'dns'
                    ? 'border-[#0066cc] dark:border-[#2997ff] text-[#1d1d1f] dark:text-white font-semibold'
                    : 'border-transparent text-[#7a7a7a] dark:text-[#cccccc]/75 font-normal'
                }`}
              >
                DNS
              </button>
              <button
                type="button"
                onClick={() => setTab('system')}
                className={`py-3 text-[13px] border-b-2 transition-colors whitespace-nowrap ${
                  tab === 'system'
                    ? 'border-[#0066cc] dark:border-[#2997ff] text-[#1d1d1f] dark:text-white font-semibold'
                    : 'border-transparent text-[#7a7a7a] dark:text-[#cccccc]/75 font-normal'
                }`}
              >
                System
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto">
              {tab === 'dns' ? (
                <form onSubmit={handleDnsSubmit} className="space-y-4 text-[13px]">
                  <p className="flex items-start gap-2 text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/80">
                    <Globe className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff] shrink-0 mt-0.5" />
                    <span>
                      Connect a local AdGuard Home or Pi-hole server to view real queried domains and services per device. Credentials stay in backend RAM only.
                    </span>
                  </p>

                  <div className="inline-flex items-center p-0.5 rounded-full bg-[#f5f5f7] dark:bg-[#252527]">
                    {(
                      [
                        { key: 'none', label: 'Off' },
                        { key: 'adguard', label: 'AdGuard Home' },
                        { key: 'pihole', label: 'Pi-hole' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setDnsProvider(opt.key)}
                        className={`px-3.5 py-1.5 rounded-full text-[12px] transition-colors whitespace-nowrap ${
                          dnsProvider === opt.key
                            ? 'bg-white dark:bg-[#3a3a3d] text-[#1d1d1f] dark:text-white font-semibold'
                            : 'text-[#7a7a7a] dark:text-[#cccccc]/80'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {dnsProvider !== 'none' && (
                    <>
                      <label className="block">
                        <span className="font-semibold text-[12px] text-[#7a7a7a] dark:text-[#cccccc] block mb-1.5">
                          Server URL
                        </span>
                        <input
                          type="text"
                          value={dnsUrl}
                          onChange={(e) => setDnsUrl(e.target.value)}
                          placeholder={dnsProvider === 'adguard' ? 'http://192.168.1.5:3000' : 'http://192.168.1.5'}
                          required
                          className="apple-input w-full px-3.5 py-2.5 font-mono text-[13px]"
                        />
                      </label>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {dnsProvider === 'adguard' && (
                          <label className="block">
                            <span className="font-semibold text-[12px] text-[#7a7a7a] dark:text-[#cccccc] block mb-1.5">
                              Username
                            </span>
                            <input
                              type="text"
                              value={dnsUser}
                              onChange={(e) => setDnsUser(e.target.value)}
                              placeholder="admin"
                              className="apple-input w-full px-3.5 py-2.5 text-[13px]"
                            />
                          </label>
                        )}

                        <label className={`block ${dnsProvider === 'pihole' ? 'sm:col-span-2' : ''}`}>
                          <span className="font-semibold text-[12px] text-[#7a7a7a] dark:text-[#cccccc] block mb-1.5">
                            {dnsProvider === 'adguard' ? 'Password' : 'Password / API Token'}{' '}
                            {dnsConfig?.passwordConfigured && (
                              <span className="text-[#0066cc] dark:text-[#2997ff] font-normal">(in RAM)</span>
                            )}
                          </span>
                          <div className="relative">
                            <input
                              type={showDnsPw ? 'text' : 'password'}
                              value={dnsPassword}
                              onChange={(e) => setDnsPassword(e.target.value)}
                              placeholder={dnsConfig?.passwordConfigured ? 'Leave blank to keep' : 'Optional if no auth'}
                              className="apple-input w-full pl-3.5 pr-9 py-2.5 text-[13px]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowDnsPw((v) => !v)}
                              aria-label={showDnsPw ? 'Hide secret' : 'Show secret'}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white"
                            >
                              {showDnsPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </label>
                      </div>
                    </>
                  )}

                  {dnsError && (
                    <div className="p-3 rounded-[11px] bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-start gap-2 text-[12px]">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{dnsError}</span>
                    </div>
                  )}

                  {dnsFeedback && (
                    <div
                      className={`p-3 rounded-[11px] flex items-start gap-2 text-[12px] ${
                        dnsFeedback.ok
                          ? 'bg-[#0066cc]/[0.08] text-[#0066cc] dark:text-[#2997ff]'
                          : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {dnsFeedback.ok ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      ) : (
                        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <span>{dnsFeedback.message}</span>
                    </div>
                  )}

                  <div className="flex justify-end pt-2 border-t border-[#f0f0f0] dark:border-white/[0.08]">
                    <button type="submit" disabled={dnsSaving} className="apple-btn-primary px-6 py-2.5 text-[14px]">
                      {dnsSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {dnsSaving ? 'Testing…' : dnsProvider === 'none' ? 'Save' : 'Save & Test'}
                    </button>
                  </div>
                </form>
              ) : tab === 'wifi' ? (
                <div className="space-y-4 text-[13px]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-2 text-[#1d1d1f] dark:text-white font-semibold text-[14px]">
                      <Wifi className="w-4 h-4 text-[#0066cc] dark:text-[#2997ff]" />
                      Current Wi-Fi Settings
                    </div>
                    <button
                      type="button"
                      disabled={wifiLoading}
                      onClick={() => void loadWifi()}
                      className="inline-flex items-center gap-1.5 text-[12px] apple-link disabled:opacity-40"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${wifiLoading ? 'animate-spin' : ''}`} />
                      Refresh
                    </button>
                  </div>

                  {wifiLoading ? (
                    <p className="py-4 text-center text-[13px] text-[#7a7a7a] dark:text-[#cccccc]">
                      Reading wireless settings from router…
                    </p>
                  ) : wifiData && wifiData.bands.length > 0 ? (
                    <div className="divide-y divide-[#f0f0f0] dark:divide-white/[0.08]">
                      {wifiData.bands.map((b) => (
                        <div key={b.band} className="py-3 first:pt-0 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-semibold text-[#0066cc] dark:text-[#2997ff]">
                              {b.band}
                            </span>
                            <span className="text-[11px] text-[#7a7a7a] dark:text-[#cccccc]/75">
                              {b.security || (b.canUpdate ? 'Writable' : 'Read-only')}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]">Name</span>
                            <span className="font-semibold text-[#1d1d1f] dark:text-white truncate">
                              {b.ssid || '—'}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]">Password</span>
                            {b.passwordReadable && b.password ? (
                              <span className="inline-flex items-center gap-2 font-mono text-[12px] text-[#1d1d1f] dark:text-white">
                                <span>{showWifiCurrentPw ? b.password : '••••••••••••'}</span>
                                <button
                                  type="button"
                                  onClick={() => setShowWifiCurrentPw((v) => !v)}
                                  aria-label={showWifiCurrentPw ? 'Hide Wi-Fi password' : 'Show Wi-Fi password'}
                                  className="text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white"
                                >
                                  {showWifiCurrentPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                </button>
                              </span>
                            ) : (
                              <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70">
                                Not exposed by firmware
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="py-2 text-[12px] text-[#7a7a7a] dark:text-[#cccccc]">
                      {wifiData?.message || 'Sign in to your router in the Router tab first.'}
                    </p>
                  )}

                  <form onSubmit={handleWifiSubmit} className="space-y-3.5 pt-3 border-t border-[#f0f0f0] dark:border-white/[0.08]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[13px] text-[#1d1d1f] dark:text-white">
                        Update Wi-Fi Name / Password
                      </span>
                      <div className="flex items-center gap-1.5">
                        {(['all', '2.4GHz', '5GHz'] as const).map((b) => (
                          <button
                            key={b}
                            type="button"
                            onClick={() => setWifiBand(b)}
                            className={`px-3 py-1 rounded-full text-[12px] transition-transform active:scale-[0.95] ${
                              wifiBand === b
                                ? 'border-2 border-[#0071e3] dark:border-[#2997ff] text-[#1d1d1f] dark:text-white font-semibold bg-white dark:bg-[#252527]'
                                : 'border border-[#e0e0e0] dark:border-white/[0.14] text-[#7a7a7a] dark:text-[#cccccc] font-normal'
                            }`}
                          >
                            {b === 'all' ? 'All' : b}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="block">
                      <span className="font-semibold text-[12px] text-[#7a7a7a] dark:text-[#cccccc] block mb-1.5">
                        New Wi-Fi Name (SSID)
                      </span>
                      <input
                        type="text"
                        value={wifiSsidInput}
                        onChange={(e) => setWifiSsidInput(e.target.value)}
                        placeholder="Leave unchanged or enter new name"
                        maxLength={32}
                        className="apple-input w-full px-3.5 py-2 text-[13px]"
                      />
                    </label>

                    <label className="block">
                      <span className="font-semibold text-[12px] text-[#7a7a7a] dark:text-[#cccccc] block mb-1.5">
                        New Wi-Fi Password (8–63 chars)
                      </span>
                      <div className="relative">
                        <input
                          type={showWifiNewPw ? 'text' : 'password'}
                          value={wifiPassInput}
                          onChange={(e) => setWifiPassInput(e.target.value)}
                          placeholder="Leave blank to keep current password"
                          maxLength={63}
                          className="apple-input w-full pl-3.5 pr-10 py-2 text-[13px] font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => setShowWifiNewPw((v) => !v)}
                          aria-label={showWifiNewPw ? 'Hide new password' : 'Show new password'}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white"
                        >
                          {showWifiNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </label>

                    <p className="text-[11px] text-[#7a7a7a] dark:text-[#cccccc]/70">
                      Passwords are sent directly to your local router and never saved in SQLite or activity logs.
                    </p>

                    {wifiError && (
                      <div className="p-3 rounded-[11px] bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-start gap-2 text-[12px]">
                        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{wifiError}</span>
                      </div>
                    )}

                    {wifiFeedback && (
                      <div
                        className={`p-3 rounded-[11px] flex items-start gap-2 text-[12px] ${
                          wifiFeedback.ok
                            ? 'bg-[#0066cc]/[0.08] text-[#0066cc] dark:text-[#2997ff]'
                            : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {wifiFeedback.ok ? (
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                        ) : (
                          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                        )}
                        <span>{wifiFeedback.message}</span>
                      </div>
                    )}

                    <div className="flex justify-end pt-2">
                      <button
                        type="submit"
                        disabled={wifiSaving || wifiLoading || !config?.passwordConfigured}
                        className="apple-btn-primary px-6 py-2.5 text-[14px]"
                      >
                        {wifiSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        {wifiSaving ? 'Updating…' : 'Update Wi-Fi'}
                      </button>
                    </div>
                  </form>
                </div>
              ) : tab === 'router' ? (
                <form onSubmit={handleSubmit} className="space-y-4 text-[13px]">
                  <p className="flex items-center gap-2 text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/80">
                    <Lock className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff] shrink-0" />
                    <span>
                      Credentials stay in backend RAM only (<code className="font-mono">127.0.0.1:5000</code>).
                    </span>
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block">
                      <span className="font-semibold text-[12px] text-[#7a7a7a] dark:text-[#cccccc] block mb-1.5">
                        Router IP Address
                      </span>
                      <input
                        type="text"
                        value={routerIp}
                        onChange={(e) => setRouterIp(e.target.value)}
                        placeholder="192.168.1.1"
                        required
                        className="apple-input w-full px-3.5 py-2.5 font-mono text-[13px]"
                      />
                    </label>

                    <label className="block">
                      <span className="font-semibold text-[12px] text-[#7a7a7a] dark:text-[#cccccc] block mb-1.5">
                        ARP Subnet
                      </span>
                      <input
                        type="text"
                        value={subnet}
                        onChange={(e) => setSubnet(e.target.value)}
                        placeholder="192.168.1.1/24"
                        required
                        className="apple-input w-full px-3.5 py-2.5 font-mono text-[13px]"
                      />
                    </label>
                  </div>

                  <label className="block">
                    <span className="font-semibold text-[12px] text-[#7a7a7a] dark:text-[#cccccc] block mb-1.5">
                      Login CGI Endpoint
                    </span>
                    <input
                      type="text"
                      value={loginPath}
                      onChange={(e) => setLoginPath(e.target.value)}
                      placeholder="/cgi-bin/login_advance.cgi"
                      required
                      className="apple-input w-full px-3.5 py-2.5 font-mono text-[13px]"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block">
                      <span className="font-semibold text-[12px] text-[#7a7a7a] dark:text-[#cccccc] block mb-1.5">
                        Username
                      </span>
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="admin"
                        autoComplete="username"
                        required
                        className="apple-input w-full px-3.5 py-2.5 text-[13px]"
                      />
                    </label>

                    <label className="block">
                      <span className="font-semibold text-[12px] text-[#7a7a7a] dark:text-[#cccccc] block mb-1.5">
                        Password{' '}
                        {config?.passwordConfigured && (
                          <span className="text-[#0066cc] dark:text-[#2997ff] font-normal">(in RAM)</span>
                        )}
                      </span>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={config?.passwordConfigured ? 'Leave blank to keep' : 'Router password'}
                          autoComplete="current-password"
                          className="apple-input w-full pl-3.5 pr-9 py-2.5 text-[13px]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white"
                        >
                          {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[13px]">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-[#333333] dark:text-[#cccccc]">
                      <input
                        type="checkbox"
                        checked={playwrightEnabled}
                        onChange={(e) => setPlaywrightEnabled(e.target.checked)}
                        className="rounded-[5px] border-[#d2d2d7] text-[#0066cc] focus:ring-[#0071e3]"
                      />
                      Playwright JS fallback
                    </label>

                    <label className="inline-flex items-center gap-2 text-[#333333] dark:text-[#cccccc]">
                      <span>Timeout (s)</span>
                      <input
                        type="number"
                        min={2}
                        max={30}
                        value={timeout}
                        onChange={(e) => setTimeoutVal(Number(e.target.value) || 8)}
                        className="apple-input w-16 px-2 py-1 font-mono text-[13px] text-center"
                      />
                    </label>
                  </div>

                  <label className="inline-flex items-center gap-2 cursor-pointer text-[#333333] dark:text-[#cccccc] text-[13px]">
                    <input
                      type="checkbox"
                      checked={testConnection}
                      onChange={(e) => setTestConnection(e.target.checked)}
                      className="rounded-[5px] border-[#d2d2d7] text-[#0066cc] focus:ring-[#0071e3]"
                    />
                    Test router login immediately after saving
                  </label>

                  {formError && (
                    <div className="p-3 rounded-[11px] bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-start gap-2 text-[12px]">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{formError}</span>
                    </div>
                  )}

                  {feedback && (
                    <div
                      className={`p-3 rounded-[11px] flex items-start gap-2 text-[12px] ${
                        feedback.ok
                          ? 'bg-[#0066cc]/[0.08] text-[#0066cc] dark:text-[#2997ff]'
                          : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {feedback.ok ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      ) : (
                        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <span>{feedback.message}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#f0f0f0] dark:border-white/[0.08]">
                    {config?.passwordConfigured ? (
                      <button
                        type="button"
                        disabled={isClearingPw}
                        onClick={() => void handleClearPassword()}
                        className="inline-flex items-center gap-1.5 text-[13px] text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {isClearingPw ? 'Clearing…' : 'Clear Password'}
                      </button>
                    ) : (
                      <span />
                    )}
                    <button type="submit" disabled={isSaving} className="apple-btn-primary px-6 py-2.5 text-[14px]">
                      {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {isSaving ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="divide-y divide-[#f0f0f0] dark:divide-white/[0.08]">
                  {/* Alerts */}
                  <div className="pb-4 flex items-center justify-between gap-3">
                    <div>
                      <h4 className="text-[14px] font-semibold text-[#1d1d1f] dark:text-white flex items-center gap-1.5">
                        <Bell className="w-4 h-4 text-[#0066cc] dark:text-[#2997ff]" />
                        New Device Alerts
                      </h4>
                      <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 mt-0.5">
                        Notify when an untrusted MAC joins
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleAlerts(!alertsEnabled)}
                      className={`px-4 py-1.5 text-[13px] shrink-0 ${alertsEnabled ? 'apple-btn-primary' : 'apple-btn-secondary-pill'}`}
                    >
                      {alertsEnabled ? 'On' : 'Enable'}
                    </button>
                  </div>

                  {/* Backup / Restore */}
                  <div className="py-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-[14px] font-semibold text-[#1d1d1f] dark:text-white">
                        Backup &amp; Restore
                      </h4>
                      <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 mt-0.5">
                        Nicknames, trusted list, and schedules (JSON)
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={onExportBackup} className="apple-btn-pearl px-3.5 py-1.5 text-[13px]">
                        <Download className="w-3.5 h-3.5" />
                        Export
                      </button>
                      <button type="button" onClick={() => fileRef.current?.click()} className="apple-btn-pearl px-3.5 py-1.5 text-[13px]">
                        <Upload className="w-3.5 h-3.5" />
                        Import
                      </button>
                      <input
                        ref={fileRef}
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) onImportBackup(file);
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </div>

                  {/* PIN Lock */}
                  <div className="py-4 space-y-2.5">
                    <h4 className="text-[14px] font-semibold text-[#1d1d1f] dark:text-white flex items-center gap-1.5">
                      <Lock className="w-4 h-4 text-[#0066cc] dark:text-[#2997ff]" />
                      Dashboard PIN ({pinEnabled ? 'Active' : 'Off'})
                    </h4>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="password"
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value)}
                        placeholder={pinEnabled ? 'New PIN (4–12 chars)' : 'Set PIN (4–12 chars)'}
                        className="apple-input px-3.5 py-2 text-[13px] font-mono flex-1 min-w-[150px]"
                      />
                      <button
                        type="button"
                        disabled={pinBusy || pinInput.trim().length < 4}
                        onClick={() => void handlePinSave(false)}
                        className="apple-btn-dark-utility px-4 py-2 text-[13px]"
                      >
                        {pinEnabled ? 'Change' : 'Set PIN'}
                      </button>
                      {pinEnabled && (
                        <button
                          type="button"
                          disabled={pinBusy}
                          onClick={() => void handlePinSave(true)}
                          className="text-[13px] text-rose-600 dark:text-rose-400 hover:underline px-2"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    {pinError && <p className="text-[12px] text-rose-600 dark:text-rose-400">{pinError}</p>}
                  </div>

                  {/* Router Reboot */}
                  <div className="pt-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-[14px] font-semibold text-[#1d1d1f] dark:text-white flex items-center gap-1.5">
                        <Power className="w-4 h-4 text-[#7a7a7a]" />
                        Reboot Router
                      </h4>
                      <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 mt-0.5">
                        Drops Wi-Fi for 60–90 seconds
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isRebooting}
                      onClick={() => void handleReboot()}
                      className="apple-btn-secondary-pill px-4 py-1.5 text-[13px]"
                    >
                      {isRebooting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {isRebooting ? 'Sending…' : 'Reboot'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
