import { motion } from 'framer-motion';
import type { DataSource } from '../types/network';
import { KpiCardsSkeleton } from './Skeletons';

interface KpiCardsProps {
  total: number;
  online: number;
  blocked: number;
  band5: number;
  band24: number;
  lan: number;
  unknownBand: number;
  source: DataSource;
  lastScan: string | null;
  isLoading?: boolean;
  isScanning?: boolean;
}

function formatScanTime(iso: string | null): string {
  if (!iso) return 'Waiting';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function KpiCards({
  total,
  online,
  blocked,
  band5,
  band24,
  lan,
  unknownBand,
  source,
  lastScan,
  isLoading = false,
  isScanning = false,
}: KpiCardsProps) {
  if (isLoading) {
    return <KpiCardsSkeleton />;
  }

  const knownBandTotal = band5 + band24 + lan;
  const denom = knownBandTotal > 0 ? knownBandTotal : total || 1;
  const pct5 = (band5 / denom) * 100;
  const pct24 = (band24 / denom) * 100;
  const pctLan = (lan / denom) * 100;

  return (
    <section className="grid grid-cols-2 lg:grid-cols-4 gap-5 lg:gap-6">
      {/* Total Devices */}
      <div className="apple-card relative overflow-hidden p-6">
        {isScanning && <div aria-hidden="true" className="scan-shimmer-bar absolute top-0 left-0 right-0 h-[1.5px]" />}
        <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc] tracking-[-0.12px]">
          Total Devices
        </p>
        <motion.p
          key={total}
          initial={{ opacity: 0.45 }}
          animate={{ opacity: 1 }}
          className="text-[40px] font-semibold tracking-tight tabular-nums text-[#1d1d1f] dark:text-white mt-1 leading-[1.1]"
        >
          {total}
        </motion.p>
        <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70 mt-2 font-mono tabular-nums truncate">
          Synced {formatScanTime(lastScan)}
        </p>
      </div>

      {/* Online */}
      <div className="apple-card relative overflow-hidden p-6">
        {isScanning && <div aria-hidden="true" className="scan-shimmer-bar absolute top-0 left-0 right-0 h-[1.5px]" />}
        <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc] tracking-[-0.12px]">
          Online
        </p>
        <motion.p
          key={online}
          initial={{ opacity: 0.45 }}
          animate={{ opacity: 1 }}
          className="text-[40px] font-semibold tracking-tight tabular-nums text-[#1d1d1f] dark:text-white mt-1 leading-[1.1]"
        >
          {online}
        </motion.p>
        <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70 mt-2 truncate">
          {source === 'router' ? 'Router direct' : source === 'arp' ? 'Local ARP' : 'No source'}
        </p>
      </div>

      {/* Bands */}
      <div className="apple-card relative overflow-hidden p-6">
        {isScanning && <div aria-hidden="true" className="scan-shimmer-bar absolute top-0 left-0 right-0 h-[1.5px]" />}
        <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc] tracking-[-0.12px]">
          Bands
        </p>
        <div className="flex items-baseline gap-2.5 mt-2 tabular-nums leading-[1.1]">
          <span className="text-[14px] text-[#7a7a7a] dark:text-[#cccccc]">
            <strong className="text-[28px] font-semibold text-[#0066cc] dark:text-[#2997ff]">{band5}</strong>{' '}
            5G
          </span>
          <span className="text-[14px] text-[#7a7a7a] dark:text-[#cccccc]">
            <strong className="text-[28px] font-semibold text-[#1d1d1f] dark:text-white">{band24}</strong>{' '}
            2.4G
          </span>
          <span className="text-[14px] text-[#7a7a7a] dark:text-[#cccccc]">
            <strong className="text-[28px] font-semibold text-[#7a7a7a] dark:text-[#cccccc]">{lan}</strong>{' '}
            LAN
          </span>
        </div>
        <div className="mt-3 h-[3px] w-full rounded-full bg-[#f0f0f0] dark:bg-white/[0.1] overflow-hidden flex">
          <motion.div className="h-full bg-[#0066cc] dark:bg-[#2997ff]" initial={false} animate={{ width: `${pct5}%` }} transition={{ duration: 0.35 }} />
          <motion.div className="h-full bg-[#1d1d1f] dark:bg-white" initial={false} animate={{ width: `${pct24}%` }} transition={{ duration: 0.35 }} />
          <motion.div className="h-full bg-[#7a7a7a]" initial={false} animate={{ width: `${pctLan}%` }} transition={{ duration: 0.35 }} />
        </div>
        {unknownBand > 0 && (
          <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70 mt-1.5 tabular-nums truncate">
            {unknownBand} unknown
          </p>
        )}
      </div>

      {/* Blocked */}
      <div className="apple-card relative overflow-hidden p-6">
        {isScanning && <div aria-hidden="true" className="scan-shimmer-bar absolute top-0 left-0 right-0 h-[1.5px]" />}
        <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc] tracking-[-0.12px]">
          Blocked
        </p>
        <motion.p
          key={blocked}
          initial={{ opacity: 0.45 }}
          animate={{ opacity: 1 }}
          className="text-[40px] font-semibold tracking-tight tabular-nums text-[#1d1d1f] dark:text-white mt-1 leading-[1.1]"
        >
          {blocked}
        </motion.p>
        <p className="text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70 mt-2 truncate">
          {source === 'router' ? 'Router MAC filter' : 'Auth required'}
        </p>
      </div>
    </section>
  );
}
