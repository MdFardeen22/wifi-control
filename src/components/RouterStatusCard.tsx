import { useState } from 'react';
import { Check, Copy, Eye, EyeOff, Minus, RefreshCw } from 'lucide-react';
import type {
  AuthStatus,
  DataSource,
  HealthApiResponse,
  RouterInfo,
  ToastItem,
  WifiBandSettings,
  WifiSettingsResponse,
} from '../types/network';
import { RouterStatusSkeleton } from './Skeletons';

interface RouterStatusCardProps {
  routerInfo: RouterInfo | null;
  wifiSettings?: WifiSettingsResponse | null;
  wifiLoading?: boolean;
  authStatus?: AuthStatus;
  health: HealthApiResponse | null;
  source: DataSource;
  arpMethod: string | null;
  scraperMethod: string;
  isLoading?: boolean;
  isScanning?: boolean;
  onOpenSettings: () => void;
  onOpenWifiSettings?: () => void;
  onRefreshWifi?: () => void;
  onNotify?: (message: string, type?: ToastItem['type'], title?: string, durationMs?: number) => void;
}

function CapabilityRow({ label, installed }: { label: string; installed: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 text-[12px] py-1.5">
      <span className="text-[#7a7a7a] dark:text-[#cccccc]">{label}</span>
      <span className="inline-flex items-center gap-1 text-[#1d1d1f] dark:text-white">
        {installed ? (
          <Check className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
        ) : (
          <Minus className="w-3.5 h-3.5 text-[#7a7a7a]" />
        )}
        {installed ? 'Ready' : 'Off'}
      </span>
    </div>
  );
}

interface GroupedWifiEntry {
  key: string;
  label: string;
  ssid: string | null;
  password: string | null;
  passwordReadable: boolean;
  security: string | null;
}

function groupWifiBands(bands: WifiBandSettings[]): GroupedWifiEntry[] {
  const groups: GroupedWifiEntry[] = [];
  for (const b of bands) {
    const existing = groups.find(
      (g) =>
        g.ssid === b.ssid &&
        g.password === b.password &&
        g.passwordReadable === b.passwordReadable &&
        g.security === b.security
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
        security: b.security,
      });
    }
  }
  return groups;
}

export function RouterStatusCard({
  routerInfo,
  wifiSettings,
  wifiLoading = false,
  authStatus = 'unknown',
  health,
  source,
  arpMethod,
  scraperMethod,
  isLoading = false,
  isScanning = false,
  onOpenSettings,
  onOpenWifiSettings,
  onRefreshWifi,
  onNotify,
}: RouterStatusCardProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const gateway = routerInfo?.ip || health?.routerIp || '192.168.1.1';
  const subnet = routerInfo?.subnet || health?.subnet || '192.168.1.1/24';
  const sourceLabel =
    source === 'router'
      ? `Router (${scraperMethod})`
      : source === 'arp'
        ? `ARP (${arpMethod || 'arp'})`
        : 'None';

  const groupedWifi = wifiSettings?.bands ? groupWifiBands(wifiSettings.bands) : [];
  const fallbackSsid = routerInfo?.ssid || null;

  const copyText = async (key: string, label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      onNotify?.(`${label} copied to clipboard.`, 'success', `${label} copied`, 2200);
      window.setTimeout(() => setCopiedKey(null), 1400);
    } catch {
      onNotify?.(`Could not copy ${label.toLowerCase()}.`, 'error', 'Copy failed');
    }
  };

  return (
    <div className="apple-card relative overflow-hidden p-6">
      {isScanning && !isLoading && (
        <div aria-hidden="true" className="scan-shimmer-bar absolute top-0 left-0 right-0 h-[1.5px]" />
      )}
      <div className="flex items-center justify-between gap-2 mb-4">
        <h4 className="text-[14px] font-semibold tracking-[-0.224px] text-[#1d1d1f] dark:text-white">
          Router &amp; Wi-Fi
        </h4>
        <div className="flex items-center gap-3">
          {onOpenWifiSettings && (
            <button type="button" onClick={onOpenWifiSettings} className="text-[12px] apple-link">
              Edit Wi-Fi
            </button>
          )}
          <button type="button" onClick={onOpenSettings} className="text-[12px] apple-link">
            Configure
          </button>
        </div>
      </div>

      {isLoading ? (
        <RouterStatusSkeleton />
      ) : (
        <>
          {/* Current Wi-Fi Name & Password */}
          <div className="rounded-[11px] bg-[#f5f5f7] dark:bg-[#252527] p-3.5 mb-4 space-y-2.5 text-[13px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#7a7a7a] dark:text-[#cccccc]/80">
                Current Wi-Fi
              </span>
              {onRefreshWifi && authStatus === 'authenticated' && (
                <button
                  type="button"
                  disabled={wifiLoading}
                  onClick={onRefreshWifi}
                  aria-label="Refresh Wi-Fi info"
                  className="text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff] disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${wifiLoading ? 'animate-spin' : ''}`} />
                </button>
              )}
            </div>

            {wifiLoading && groupedWifi.length === 0 ? (
              <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70">
                Loading Wi-Fi name and password…
              </p>
            ) : groupedWifi.length > 0 ? (
              <div className="space-y-3">
                {groupedWifi.map((entry) => (
                  <div
                    key={entry.key}
                    className="space-y-1.5 pt-2 first:pt-0 border-t first:border-t-0 border-[#e0e0e0]/70 dark:border-white/[0.08]"
                  >
                    {groupedWifi.length > 1 && (
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[#0066cc] dark:text-[#2997ff]">
                          {entry.label}
                        </span>
                        {entry.security && (
                          <span className="text-[#7a7a7a] dark:text-[#cccccc]/70">{entry.security}</span>
                        )}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#7a7a7a] dark:text-[#cccccc] text-[12px] shrink-0">Name</span>
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span className="font-semibold text-[#1d1d1f] dark:text-white truncate">
                          {entry.ssid || fallbackSsid || '—'}
                        </span>
                        {(entry.ssid || fallbackSsid) && (
                          <button
                            type="button"
                            onClick={() =>
                              void copyText(
                                `ssid-${entry.key}`,
                                'Wi-Fi name',
                                String(entry.ssid || fallbackSsid)
                              )
                            }
                            aria-label="Copy Wi-Fi name"
                            className="text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff] shrink-0"
                          >
                            {copiedKey === `ssid-${entry.key}` ? (
                              <Check className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#7a7a7a] dark:text-[#cccccc] text-[12px] shrink-0">Password</span>
                      {entry.passwordReadable && entry.password ? (
                        <span className="inline-flex items-center gap-1.5 min-w-0 font-mono text-[12px] text-[#1d1d1f] dark:text-white">
                          <span className="truncate">
                            {showPassword ? entry.password : '••••••••••••'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? 'Hide Wi-Fi password' : 'Show Wi-Fi password'}
                            className="text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white shrink-0"
                          >
                            {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyText(`pw-${entry.key}`, 'Wi-Fi password', entry.password!)}
                            aria-label="Copy Wi-Fi password"
                            className="text-[#7a7a7a] hover:text-[#0066cc] dark:hover:text-[#2997ff] shrink-0"
                          >
                            {copiedKey === `pw-${entry.key}` ? (
                              <Check className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </span>
                      ) : (
                        <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70">
                          Not exposed by firmware
                        </span>
                      )}
                    </div>

                    {groupedWifi.length === 1 && entry.security && (
                      <div className="flex items-center justify-between gap-2 text-[12px]">
                        <span className="text-[#7a7a7a] dark:text-[#cccccc]">Security</span>
                        <span className="text-[#333333] dark:text-[#cccccc]">
                          {entry.security} ({entry.label})
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#7a7a7a] dark:text-[#cccccc] text-[12px]">Name</span>
                  <span className="font-semibold text-[#1d1d1f] dark:text-white truncate">
                    {fallbackSsid || (authStatus === 'authenticated' ? 'Unavailable' : 'Sign in required')}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#7a7a7a] dark:text-[#cccccc] text-[12px]">Password</span>
                  <span className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70">
                    {authStatus === 'authenticated' ? 'Click Edit Wi-Fi to load' : 'Sign in to view'}
                  </span>
                </div>
              </div>
            )}
          </div>

          <dl className="space-y-2.5 text-[13px]">
            <div className="flex justify-between gap-2">
              <dt className="text-[#7a7a7a] dark:text-[#cccccc]">IP</dt>
              <dd className="font-mono tabular-nums text-[#1d1d1f] dark:text-white">{gateway}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#7a7a7a] dark:text-[#cccccc]">Subnet</dt>
              <dd className="font-mono tabular-nums text-[#1d1d1f] dark:text-white">{subnet}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#7a7a7a] dark:text-[#cccccc]">Source</dt>
              <dd className="text-[#1d1d1f] dark:text-white">{sourceLabel}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#7a7a7a] dark:text-[#cccccc]">Auth</dt>
              <dd className={health?.credentialsConfigured ? 'text-[#0066cc] dark:text-[#2997ff] font-semibold' : 'text-[#7a7a7a] dark:text-[#cccccc]'}>
                {health ? (health.credentialsConfigured ? 'RAM set' : 'Not set') : 'Offline'}
              </dd>
            </div>
            {routerInfo?.model && (
              <div className="flex justify-between gap-2 pt-2.5 border-t border-[#f0f0f0] dark:border-white/[0.08]">
                <dt className="text-[#7a7a7a] dark:text-[#cccccc]">Model</dt>
                <dd className="text-[#1d1d1f] dark:text-white truncate">{routerInfo.model}</dd>
              </div>
            )}
            {routerInfo?.firmware && (
              <div className="flex justify-between gap-2">
                <dt className="text-[#7a7a7a] dark:text-[#cccccc]">Firmware</dt>
                <dd className="font-mono text-[12px] text-[#1d1d1f] dark:text-white truncate">{routerInfo.firmware}</dd>
              </div>
            )}
            {routerInfo?.uptime && (
              <div className="flex justify-between gap-2">
                <dt className="text-[#7a7a7a] dark:text-[#cccccc]">Uptime</dt>
                <dd className="font-mono tabular-nums text-[#1d1d1f] dark:text-white truncate">{routerInfo.uptime}</dd>
              </div>
            )}
          </dl>

          {health?.capabilities && (
            <div className="mt-4 pt-3 border-t border-[#f0f0f0] dark:border-white/[0.08]">
              <CapabilityRow label="Scapy" installed={health.capabilities.scapyInstalled} />
              <CapabilityRow label="Playwright" installed={health.capabilities.playwrightInstalled} />
              <CapabilityRow label="OUI lookup" installed={health.capabilities.macLookupInstalled} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
