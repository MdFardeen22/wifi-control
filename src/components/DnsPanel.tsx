import { useCallback, useEffect, useMemo, useState } from 'react';
import { Globe, Loader2, RefreshCw, Search, ShieldBan, X } from 'lucide-react';
import type { DnsQueriesResponse, NetworkDevice, PublicDnsConfig } from '../types/network';
import { identifyService } from '../utils/dnsServiceLabel';
import { formatTime12 } from '../utils/formatTime';

interface DnsPanelProps {
  dnsConfig: PublicDnsConfig | null;
  devices: NetworkDevice[];
  offlineDevices: NetworkDevice[];
  onFetchQueries: (params?: { client?: string; search?: string; limit?: number }) => Promise<DnsQueriesResponse>;
  onOpenDetails: (device: NetworkDevice) => void;
  onOpenDnsSettings: () => void;
}

export function DnsPanel({
  dnsConfig,
  devices,
  offlineDevices,
  onFetchQueries,
  onOpenDetails,
  onOpenDnsSettings,
}: DnsPanelProps) {
  const [data, setData] = useState<DnsQueriesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'all' | 'allowed' | 'blocked'>('all');

  const isConfigured = Boolean(dnsConfig && dnsConfig.provider !== 'none' && dnsConfig.url);

  const deviceByIp = useMemo(() => {
    const map = new Map<string, NetworkDevice>();
    for (const d of offlineDevices) {
      if (d.ip && d.ip !== 'Unknown') map.set(d.ip, d);
    }
    for (const d of devices) {
      if (d.ip && d.ip !== 'Unknown') map.set(d.ip, d);
    }
    return map;
  }, [devices, offlineDevices]);

  const loadQueries = useCallback(async () => {
    if (!isConfigured) return;
    setLoading(true);
    setError(null);
    try {
      const res = await onFetchQueries({
        client: clientFilter === 'ALL' ? undefined : clientFilter,
        search: search.trim() || undefined,
        limit: 150,
      });
      if (!res.ok) {
        setError(res.error || res.message || 'Could not load DNS queries.');
        return;
      }
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reach DNS server.');
    } finally {
      setLoading(false);
    }
  }, [clientFilter, isConfigured, onFetchQueries, search]);

  useEffect(() => {
    if (isConfigured) {
      void loadQueries();
    }
  }, [isConfigured, clientFilter, loadQueries]);

  const filteredQueries = useMemo(() => {
    const list = data?.queries || [];
    const q = search.trim().toLowerCase();
    return list.filter((item) => {
      if (statusFilter === 'allowed' && item.blocked) return false;
      if (statusFilter === 'blocked' && !item.blocked) return false;
      if (!q) return true;
      const service = identifyService(item.domain) || '';
      const dev = deviceByIp.get(item.clientIp);
      const devName = dev ? `${dev.nickname || ''} ${dev.name}` : '';
      return (
        item.domain.toLowerCase().includes(q) ||
        item.clientIp.toLowerCase().includes(q) ||
        service.toLowerCase().includes(q) ||
        devName.toLowerCase().includes(q)
      );
    });
  }, [data?.queries, deviceByIp, search, statusFilter]);

  const clientOptions = useMemo(() => {
    const ips = new Set<string>();
    for (const d of devices) {
      if (d.ip && d.ip !== 'Unknown' && !d.isGateway) ips.add(d.ip);
    }
    for (const item of data?.queries || []) {
      if (item.clientIp) ips.add(item.clientIp);
    }
    return Array.from(ips)
      .map((ip) => {
        const d = deviceByIp.get(ip);
        return { ip, label: d ? `${d.nickname || d.name} (${ip})` : ip };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [data?.queries, deviceByIp, devices]);

  if (!isConfigured) {
    return (
      <div className="px-4 sm:px-6 py-16 text-center flex flex-col items-center">
        <Globe className="w-6 h-6 text-[#7a7a7a] mb-3" />
        <h4 className="text-[17px] font-semibold tracking-[-0.374px] text-[#1d1d1f] dark:text-white">
          Connect AdGuard Home or Pi-hole
        </h4>
        <p className="text-[13px] sm:text-[14px] text-[#7a7a7a] dark:text-[#cccccc] max-w-md mt-1.5">
          ISP routers do not expose per-device websites or app DNS queries. Point this panel at a local AdGuard Home or Pi-hole server to view real queried domains and services per device.
        </p>
        <button
          type="button"
          onClick={onOpenDnsSettings}
          className="apple-btn-primary mt-5 px-5 py-2 text-[14px]"
        >
          Configure DNS
        </button>
      </div>
    );
  }

  const topDomains = data?.topDomains || [];

  return (
    <div className="flex flex-col flex-1">
      <div className="px-4 sm:px-6 py-3 sm:py-3.5 border-b border-[#f0f0f0] dark:border-white/[0.08] space-y-2.5 sm:space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
          <div className="relative w-full sm:flex-1 sm:max-w-sm lg:max-w-md xl:max-w-lg">
            <Search className="w-3.5 h-3.5 text-[#7a7a7a] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search domain, service, IP, or device…"
              className="apple-search-input w-full pl-9 pr-8 text-[13px]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear DNS search"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2.5">
            <select
              value={clientFilter}
              onChange={(e) => setClientFilter(e.target.value)}
              aria-label="Filter DNS queries by device"
              className="apple-input px-3 py-1.5 text-[12px] flex-1 sm:flex-none sm:max-w-[230px]"
            >
              <option value="ALL">All devices</option>
              {clientOptions.map((opt) => (
                <option key={opt.ip} value={opt.ip}>
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={loading}
              onClick={() => void loadQueries()}
              aria-label="Refresh DNS queries"
              title="Refresh DNS queries"
              className="inline-flex items-center gap-1.5 text-[12px] apple-link shrink-0 disabled:opacity-40"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <button
              type="button"
              onClick={onOpenDnsSettings}
              className="text-[12px] text-[#7a7a7a] hover:text-[#1d1d1f] dark:hover:text-white shrink-0"
            >
              Settings
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex items-center p-0.5 rounded-full bg-[#f5f5f7] dark:bg-[#252527]">
            {(
              [
                { key: 'all', label: 'All' },
                { key: 'allowed', label: 'Allowed' },
                { key: 'blocked', label: 'Blocked' },
              ] as const
            ).map((opt) => {
              const active = statusFilter === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setStatusFilter(opt.key)}
                  className={`px-3 py-1 rounded-full text-[12px] whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-white dark:bg-[#3a3a3d] text-[#1d1d1f] dark:text-white font-semibold'
                      : 'text-[#7a7a7a] dark:text-[#cccccc]/80 hover:text-[#1d1d1f] dark:hover:text-white font-normal'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {topDomains.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar max-w-full text-[11px] text-[#7a7a7a] dark:text-[#cccccc]/80">
              {topDomains.slice(0, 5).map((td) => {
                const svc = identifyService(td.domain);
                return (
                  <button
                    key={td.domain}
                    type="button"
                    onClick={() => setSearch(svc || td.domain)}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#f5f5f7] dark:bg-[#252527] hover:text-[#0066cc] dark:hover:text-[#2997ff] whitespace-nowrap shrink-0"
                  >
                    <span className="truncate max-w-[140px]">{svc || td.domain}</span>
                    <span className="font-mono tabular-nums opacity-70">{td.count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {error ? (
        <div className="px-4 sm:px-6 py-14 text-center space-y-2">
          <p className="text-[14px] text-rose-600 dark:text-rose-400">{error}</p>
          <button type="button" onClick={onOpenDnsSettings} className="text-[13px] apple-link">
            Check DNS settings
          </button>
        </div>
      ) : loading && filteredQueries.length === 0 ? (
        <div className="px-4 sm:px-6 py-14 text-center text-[13px] text-[#7a7a7a] dark:text-[#cccccc]/70">
          Loading DNS queries from {dnsConfig?.provider === 'pihole' ? 'Pi-hole' : 'AdGuard Home'}…
        </div>
      ) : filteredQueries.length === 0 ? (
        <div className="px-4 sm:px-6 py-14 text-center text-[14px] text-[#7a7a7a] dark:text-[#cccccc]/70">
          No matching DNS queries found.
        </div>
      ) : (
        <>
          <div className="hidden md:block overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#e0e0e0] dark:border-white/[0.1] text-[12px] font-semibold tracking-[-0.12px] text-[#7a7a7a] dark:text-[#cccccc]">
                  <th className="py-3.5 px-6">Domain / Service</th>
                  <th className="py-3.5 px-3">Device</th>
                  <th className="py-3.5 px-3">Status</th>
                  <th className="py-3.5 px-6 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0] dark:divide-white/[0.06] text-[13px]">
                {filteredQueries.map((q) => {
                  const service = identifyService(q.domain);
                  const dev = deviceByIp.get(q.clientIp);
                  return (
                    <tr key={q.id} className="hover:bg-[#f5f5f7] dark:hover:bg-[#2a2a2c] transition-colors">
                      <td className="py-3 px-6 max-w-[360px] xl:max-w-[520px]">
                        <div className="flex items-center gap-2 min-w-0">
                          {service && (
                            <span className="text-[11px] font-semibold text-[#0066cc] dark:text-[#2997ff] shrink-0">
                              {service}
                            </span>
                          )}
                          <span className="font-mono text-[12px] text-[#1d1d1f] dark:text-white truncate">
                            {q.domain}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {dev ? (
                          <button
                            type="button"
                            onClick={() => onOpenDetails(dev)}
                            className="apple-link font-semibold"
                          >
                            {dev.nickname || dev.name}
                          </button>
                        ) : (
                          <span className="font-mono text-[12px] text-[#333333] dark:text-[#cccccc]">
                            {q.clientIp || '—'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-[12px]">
                        {q.blocked ? (
                          <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold">
                            <ShieldBan className="w-3 h-3" />
                            Blocked
                          </span>
                        ) : (
                          <span className="text-[#7a7a7a] dark:text-[#cccccc]/75">Allowed</span>
                        )}
                      </td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75 whitespace-nowrap">
                        {formatTime12(q.timestamp)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-[#f0f0f0] dark:divide-white/[0.06]">
            {filteredQueries.map((q) => {
              const service = identifyService(q.domain);
              const dev = deviceByIp.get(q.clientIp);
              return (
                <div key={q.id} className="p-4 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {service && (
                        <span className="text-[11px] font-semibold text-[#0066cc] dark:text-[#2997ff] mr-1.5">
                          {service}
                        </span>
                      )}
                      <span className="font-mono text-[12px] text-[#1d1d1f] dark:text-white break-all">
                        {q.domain}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] text-[#7a7a7a] shrink-0">
                      {formatTime12(q.timestamp)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/75">
                    {dev ? (
                      <button type="button" onClick={() => onOpenDetails(dev)} className="apple-link">
                        {dev.nickname || dev.name}
                      </button>
                    ) : (
                      <span className="font-mono">{q.clientIp || '—'}</span>
                    )}
                    <span className={q.blocked ? 'text-rose-600 dark:text-rose-400 font-semibold' : ''}>
                      {q.blocked ? 'Blocked' : 'Allowed'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
