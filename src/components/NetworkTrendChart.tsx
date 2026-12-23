import type { MetricsPoint } from '../types/network';

interface NetworkTrendChartProps {
  points: MetricsPoint[];
}

function formatTick(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function NetworkTrendChart({ points }: NetworkTrendChartProps) {
  const hasSeries = points.length >= 2;
  const width = 400;
  const height = 96;
  const padX = 4;
  const padY = 8;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const maxVal = Math.max(4, ...points.map((p) => Math.max(p.total, p.online, p.blocked)));

  const toX = (i: number) => padX + (i / Math.max(1, points.length - 1)) * innerW;
  const toY = (v: number) => padY + innerH - (v / maxVal) * innerH;

  const onlineLine = hasSeries
    ? points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.online).toFixed(1)}`).join(' ')
    : '';
  const onlineArea = hasSeries
    ? `${onlineLine} L ${toX(points.length - 1).toFixed(1)} ${(padY + innerH).toFixed(1)} L ${padX} ${(padY + innerH).toFixed(1)} Z`
    : '';
  const blockedLine = hasSeries
    ? points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.blocked).toFixed(1)}`).join(' ')
    : '';

  const latest = points[points.length - 1];

  return (
    <section className="apple-card p-6">
      <div className="flex items-center justify-between gap-2 mb-4">
        <h3 className="text-[14px] font-semibold tracking-[-0.224px] text-[#1d1d1f] dark:text-white">
          Trend
        </h3>
        {hasSeries && (
          <div className="flex items-center gap-3 text-[12px] text-[#7a7a7a] dark:text-[#cccccc]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-[2px] rounded-full bg-[#0066cc] dark:bg-[#2997ff] inline-block" />
              Online
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-[2px] rounded-full bg-[#1d1d1f] dark:bg-[#cccccc] inline-block" />
              Blocked
            </span>
          </div>
        )}
      </div>

      {!hasSeries ? (
        <div className="h-[88px] flex items-center justify-center text-[12px] text-[#7a7a7a] dark:text-[#cccccc]/70 text-center">
          Appears after 2 scans.
        </div>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-[88px] block"
            preserveAspectRatio="none"
            aria-label="Online and blocked host trend"
          >
            <line
              x1={padX}
              y1={padY + innerH}
              x2={width - padX}
              y2={padY + innerH}
              stroke="currentColor"
              className="text-[#e0e0e0] dark:text-white/[0.1]"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
            <path d={onlineArea} className="fill-[#0066cc]/[0.06] dark:fill-[#2997ff]/[0.1]" />
            <path
              d={onlineLine}
              fill="none"
              stroke="currentColor"
              className="text-[#0066cc] dark:text-[#2997ff]"
              strokeWidth="1.75"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
            <path
              d={blockedLine}
              fill="none"
              stroke="currentColor"
              className="text-[#1d1d1f] dark:text-[#cccccc]"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          </svg>
          <div className="flex items-center justify-between text-[12px] font-mono tabular-nums text-[#7a7a7a] dark:text-[#cccccc]/70 mt-2">
            <span>{formatTick(points[0].timestamp)}</span>
            <span>Peak {Math.max(...points.map((p) => p.online))}</span>
            <span>{formatTick(latest.timestamp)}</span>
          </div>
        </>
      )}
    </section>
  );
}
