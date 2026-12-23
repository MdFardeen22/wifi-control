import { Cable, Minus } from 'lucide-react';
import type { DeviceBand } from '../types/network';

interface SignalBarsProps {
  signal: number | null;
  band: DeviceBand;
}

export function SignalBars({ signal, band }: SignalBarsProps) {
  if (band === 'LAN') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] font-normal text-[#1d1d1f] dark:text-white">
        <Cable className="w-3.5 h-3.5 text-[#0066cc] dark:text-[#2997ff]" />
        Wired
      </span>
    );
  }

  if (signal === null || Number.isNaN(signal)) {
    return (
      <span
        className="inline-flex items-center gap-1 text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70"
        title="Signal strength (dBm) is available when connected to your router"
      >
        <Minus className="w-3 h-3" />
        N/A
      </span>
    );
  }

  const level = signal >= -55 ? 4 : signal >= -67 ? 3 : signal >= -78 ? 2 : 1;
  const barColor =
    level >= 3
      ? 'bg-[#0066cc] dark:bg-[#2997ff]'
      : level === 2
        ? 'bg-[#7a7a7a] dark:bg-[#cccccc]'
        : 'bg-rose-500';

  return (
    <div className="inline-flex items-center gap-2">
      <div className="inline-flex items-end gap-0.5 h-4" aria-label={`Signal ${signal} dBm`}>
        {[1, 2, 3, 4].map((bar) => (
          <span
            key={bar}
            className={`w-1 rounded-full transition-colors ${
              bar <= level ? barColor : 'bg-[#d2d2d7] dark:bg-white/[0.15]'
            }`}
            style={{ height: `${bar * 3 + 3}px` }}
          />
        ))}
      </div>
      <span className="text-[12px] font-mono tabular-nums text-[#333333] dark:text-[#cccccc]">
        {signal} dBm
      </span>
    </div>
  );
}
