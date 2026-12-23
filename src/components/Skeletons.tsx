import type { CSSProperties } from 'react';

interface ShimmerBlockProps {
  className?: string;
  delayMs?: number;
}

export function ShimmerBlock({ className = '', delayMs = 0 }: ShimmerBlockProps) {
  const style: CSSProperties | undefined =
    delayMs > 0
      ? ({ '--shimmer-delay': `${delayMs}ms` } as CSSProperties)
      : undefined;

  return <div aria-hidden="true" style={style} className={`skeleton-shimmer rounded-[8px] ${className}`} />;
}

export function KpiCardsSkeleton() {
  return (
    <section
      aria-label="Loading metrics"
      aria-busy="true"
      className="grid grid-cols-2 lg:grid-cols-4 gap-5 lg:gap-6"
    >
      {[0, 1, 2, 3].map((idx) => (
        <div key={idx} className="apple-card p-6 space-y-3">
          <ShimmerBlock className="h-3 w-20" delayMs={idx * 70} />
          <ShimmerBlock className="h-9 w-16" delayMs={idx * 70 + 50} />
          <ShimmerBlock className="h-3 w-24" delayMs={idx * 70 + 90} />
        </div>
      ))}
    </section>
  );
}

const SKELETON_ROWS = [
  { nameW: 'w-28', brandW: 'w-16' },
  { nameW: 'w-36', brandW: 'w-20' },
  { nameW: 'w-24', brandW: 'w-14' },
  { nameW: 'w-32', brandW: 'w-24' },
  { nameW: 'w-28', brandW: 'w-16' },
  { nameW: 'w-32', brandW: 'w-20' },
];

export function DeviceTableSkeleton({ rows = 6 }: { rows?: number }) {
  const items = SKELETON_ROWS.slice(0, Math.min(rows, SKELETON_ROWS.length));

  return (
    <div aria-label="Loading devices" aria-busy="true" className="flex-1">
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[780px]">
          <thead>
            <tr className="border-b border-[#e0e0e0] dark:border-white/[0.1] text-[12px] font-semibold tracking-[-0.12px] text-[#7a7a7a] dark:text-[#cccccc]">
              <th className="py-3.5 pl-6 pr-2 w-9" aria-label="Select" />
              <th className="py-3.5 px-3">Device Name</th>
              <th className="py-3.5 px-3">Brand</th>
              <th className="py-3.5 px-3">IP Address</th>
              <th className="py-3.5 px-3">MAC Address</th>
              <th className="py-3.5 px-3">Band</th>
              <th className="py-3.5 px-3">Signal</th>
              <th className="py-3.5 px-6 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f0f0f0] dark:divide-white/[0.06]">
            {items.map((row, idx) => {
              const d = idx * 65;
              return (
                <tr key={idx}>
                  <td className="py-4 pl-6 pr-2" />
                  <td className="py-4 px-3">
                    <div className="flex items-center gap-3">
                      <ShimmerBlock className="w-4 h-4 shrink-0" delayMs={d} />
                      <ShimmerBlock className={`h-3.5 ${row.nameW}`} delayMs={d + 35} />
                    </div>
                  </td>
                  <td className="py-4 px-3">
                    <ShimmerBlock className={`h-3.5 ${row.brandW}`} delayMs={d + 50} />
                  </td>
                  <td className="py-4 px-3">
                    <ShimmerBlock className="h-3.5 w-24" delayMs={d + 70} />
                  </td>
                  <td className="py-4 px-3">
                    <ShimmerBlock className="h-3.5 w-32" delayMs={d + 90} />
                  </td>
                  <td className="py-4 px-3">
                    <ShimmerBlock className="h-3.5 w-10" delayMs={d + 110} />
                  </td>
                  <td className="py-4 px-3">
                    <ShimmerBlock className="h-3.5 w-14" delayMs={d + 130} />
                  </td>
                  <td className="py-4 px-6">
                    <div className="flex justify-end gap-2">
                      <ShimmerBlock className="h-3.5 w-12 rounded-full" delayMs={d + 145} />
                      <ShimmerBlock className="h-3.5 w-4 rounded-full" delayMs={d + 160} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="md:hidden divide-y divide-[#f0f0f0] dark:divide-white/[0.06]">
        {items.slice(0, 4).map((row, idx) => {
          const d = idx * 70;
          return (
            <div key={idx} className="p-5 space-y-2.5">
              <div className="flex justify-between gap-2">
                <ShimmerBlock className={`h-3.5 ${row.nameW}`} delayMs={d} />
                <ShimmerBlock className="h-3.5 w-10" delayMs={d + 40} />
              </div>
              <ShimmerBlock className="h-3 w-40" delayMs={d + 80} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ActivityLogSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-label="Loading activity" aria-busy="true" className="space-y-4">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="flex items-start gap-2.5">
          <ShimmerBlock className="w-1.5 h-1.5 rounded-full mt-2 shrink-0" delayMs={idx * 70} />
          <div className="flex-1 space-y-1.5">
            <div className="flex justify-between gap-2">
              <ShimmerBlock className="h-3 w-32" delayMs={idx * 70 + 30} />
              <ShimmerBlock className="h-2.5 w-10" delayMs={idx * 70 + 60} />
            </div>
            <ShimmerBlock className="h-2.5 w-24" delayMs={idx * 70 + 90} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function RouterStatusSkeleton() {
  return (
    <div aria-label="Loading gateway" aria-busy="true" className="space-y-3">
      {['w-20', 'w-24', 'w-20', 'w-16'].map((w, idx) => (
        <div key={idx} className="flex justify-between gap-3">
          <ShimmerBlock className="h-3 w-14" delayMs={idx * 60} />
          <ShimmerBlock className={`h-3 ${w}`} delayMs={idx * 60 + 40} />
        </div>
      ))}
    </div>
  );
}
